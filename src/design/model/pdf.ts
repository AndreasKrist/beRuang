import { inkOf, type Cmyk, type PrintProfile } from './icc.ts';
import { ptPerPx } from './units.ts';
import { hasWidths, widthOutline } from './widths.ts';
import { SMALL_CAP_SCALE, smallCapsRuns } from './typography.ts';
import { applyTextCase } from './contrast.ts';
import { childrenOf, hasChildren, worldMatrix } from './document.ts';
import { jobKey, needsPicture, pageIsPicture, runId, runNeedsPicture, visualBox } from './fallback.ts';
import { localMatrix, type Matrix } from './geometry.ts';
import { runsOf } from './runs.ts';
import { warpPaths } from './warp.ts';
import type { TextLine } from './svgExport.ts';
import { buildPathPolyline, isOnPath, layoutCharsOnPath, resolveTextPathInLocalSpace, splitGraphemes } from './textPath.ts';
import type { BlendMode, DesignDocument, DesignNode, GradientPaint, Paint, Rect, VectorPath, VectorShape } from './types.ts';
import { areasOf } from './network.ts';
import { isStraight, linesOf, outlineOf, segmentsOf, transformPaths } from './vector.ts';

/** One raster page: a JPEG that fills a page of this many points (1/72 inch). */
export interface PdfPage {
  jpeg: Uint8Array;
  /** Ink amounts instead of the JPEG, for a CMYK file. */
  inks?: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  /** Trim width & height in PDF points (1/72 inch). */
  width: number;
  height: number;
}

export interface PdfPrintOptions {
  /** Outer bleed in millimeters (e.g. 0, 3, 5). */
  bleedMm?: number;
  /** Draw corner hairline crop marks outside TrimBox. */
  cropMarks?: boolean;
  /** 'cmyk' writes ink amounts. With a `profile` they are the real ones and the profile goes into the file; without, a plain guess. */
  colorSpace?: 'rgb' | 'cmyk';
  profile?: PrintProfile;
}

export const MM_TO_PT = 72 / 25.4;

export interface PrintPageBoxes {
  mediaW: number;
  mediaH: number;
  bleedPt: number;
  markMarginPt: number;
  trimBox: [number, number, number, number];
  bleedBox: [number, number, number, number];
}

/** Computes PDF MediaBox, BleedBox, and TrimBox in points for a page with optional bleed & crop marks. */
export function computePrintBoxes(trimW: number, trimH: number, opts?: PdfPrintOptions): PrintPageBoxes {
  const bleedPt = Math.max(0, opts?.bleedMm ?? 0) * MM_TO_PT;
  const markMarginPt = opts?.cropMarks ? 18 : 0;
  const bleedX0 = markMarginPt;
  const bleedY0 = markMarginPt;
  const bleedX1 = markMarginPt + trimW + bleedPt * 2;
  const bleedY1 = markMarginPt + trimH + bleedPt * 2;
  const trimX0 = markMarginPt + bleedPt;
  const trimY0 = markMarginPt + bleedPt;
  const trimX1 = trimX0 + trimW;
  const trimY1 = trimY0 + trimH;
  return {
    mediaW: trimW + (bleedPt + markMarginPt) * 2,
    mediaH: trimH + (bleedPt + markMarginPt) * 2,
    bleedPt,
    markMarginPt,
    trimBox: [trimX0, trimY0, trimX1, trimY1],
    bleedBox: [bleedX0, bleedY0, bleedX1, bleedY1],
  };
}

/** Naive sRGB [0..1] to DeviceCMYK [0..1] (for unprofiled print previews; ICC separation is separate). */
export function rgbToCmyk(r: number, g: number, b: number): [number, number, number, number] {
  const k = 1 - Math.max(r, g, b);
  if (k >= 1 - 1e-6) return [0, 0, 0, 1];
  const inv = 1 - k;
  return [(1 - r - k) / inv, (1 - g - k) / inv, (1 - b - k) / inv, k];
}

function cropMarkOps(boxes: PrintPageBoxes): string {
  const [x0, y0, x1, y1] = boxes.trimBox;
  const gap = Math.max(4, boxes.bleedPt + 2);
  const len = 10;
  const lines = [
    // Bottom-left corner
    `${num(x0 - gap - len)} ${num(y0)} m ${num(x0 - gap)} ${num(y0)} l`,
    `${num(x0)} ${num(y0 - gap - len)} m ${num(x0)} ${num(y0 - gap)} l`,
    // Bottom-right corner
    `${num(x1 + gap)} ${num(y0)} m ${num(x1 + gap + len)} ${num(y0)} l`,
    `${num(x1)} ${num(y0 - gap - len)} m ${num(x1)} ${num(y0 - gap)} l`,
    // Top-left corner
    `${num(x0 - gap - len)} ${num(y1)} m ${num(x0 - gap)} ${num(y1)} l`,
    `${num(x0)} ${num(y1 + gap)} m ${num(x0)} ${num(y1 + gap + len)} l`,
    // Top-right corner
    `${num(x1 + gap)} ${num(y1)} m ${num(x1 + gap + len)} ${num(y1)} l`,
    `${num(x1)} ${num(y1 + gap)} m ${num(x1)} ${num(y1 + gap + len)} l`,
  ];
  return ['q', '0.25 w', '0 0 0 1 K', ...lines, 'S', 'Q'].join('\n');
}

export interface VectorPdfFont {
  key: string;
  family: string;
  weight: number;
  italic: boolean;
  /** Raw TrueType SFNT bytes (starts with 0x00010000 or 'true') to embed as /FontFile2. */
  ttfBytes?: Uint8Array;
  ascent?: number;
  descent?: number;
  capHeight?: number;
  bbox?: [number, number, number, number];
  /** WinAnsi advance widths (1000-unit em space) for char codes 32..255. */
  widths?: number[];
}

export interface VectorPdfImage {
  jpeg: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  /** Used instead of the JPEG in a CMYK file. */
  inks?: Uint8Array;
  alpha?: Uint8Array;
}

/** How packed ink amounts are written: every pixel as the difference to the one before it. */
const INKS = (width: number, height: number, size: number): string => `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 2 /Colors 4 /BitsPerComponent 8 /Columns ${width} >> /Length ${size}`;

/** Says what the ink amounts are meant for, and brings the profile along. */
const intentOf = (p: PrintProfile, id: number): string => `/OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX /OutputConditionIdentifier (FOGRA39) /RegistryName (http://www.color.org) /Info (${p.name.replace(/[()\\]/g, '')}) /DestOutputProfile ${id} 0 R >>]`;

/** A picture with see-through parts: colors and how solid each pixel is, both packed with zlib. */
export interface PdfPicture { rgb: Uint8Array; /** `rgb` holds ink amounts instead. */ inks?: boolean; alpha: Uint8Array; pixelWidth: number; pixelHeight: number; box: Rect }

export interface VectorPdfHelp {
  /** Layers PDF has no words for, drawn by the engine. See `fallback.ts`. */
  picture?: (pageId: string, key: string) => PdfPicture | null;
  /** The real letter shapes of a text layer, with swashes and all. The words go under them, unseen, so they can still be selected. */
  letters?: (pageId: string, nodeId: string) => { color?: string; paths: VectorPath[] }[] | null;
  lines: (n: DesignNode) => TextLine[];
  image: (imageId: string) => VectorPdfImage | null;
  imageBox: (p: Extract<Paint, { type: 'image' }>, iw: number, ih: number, w: number, h: number) => Rect;
  font?: (family: string, weight: number, italic: boolean) => VectorPdfFont | null;
  booleanOutline?: (doc: DesignDocument, n: DesignNode) => { paths: VectorPath[]; evenOdd: boolean } | null;
}

export interface VectorPdfPageInput {
  doc: DesignDocument;
  id: string;
  bounds: Rect;
}

/** PDF has every mixing mode except plus lighter; a page with that one is a picture. */
const PDF_BLENDS: Record<BlendMode, string> = {
  normal: 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', darken: 'Darken', lighten: 'Lighten',
  'color-dodge': 'ColorDodge', 'color-burn': 'ColorBurn', 'hard-light': 'HardLight', 'soft-light': 'SoftLight',
  difference: 'Difference', exclusion: 'Exclusion', hue: 'Hue', saturation: 'Saturation', color: 'Color', luminosity: 'Luminosity',
  'plus-lighter': 'Screen',
};

const num = (v: number): string => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const n = parseInt(clean.slice(0, 6), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function standardPdfFontName(family: string, weight: number, italic: boolean): string {
  const bold = weight >= 600;
  if (/mono|code|courier/i.test(family)) {
    if (bold && italic) return 'Courier-BoldOblique';
    if (bold) return 'Courier-Bold';
    if (italic) return 'Courier-Oblique';
    return 'Courier';
  }
  if (/serif|playfair|lora|fraunces|garamond|georgia|times|merriweather/i.test(family) && !/sans/i.test(family)) {
    if (bold && italic) return 'Times-BoldItalic';
    if (bold) return 'Times-Bold';
    if (italic) return 'Times-Italic';
    return 'Times-Roman';
  }
  if (bold && italic) return 'Helvetica-BoldOblique';
  if (bold) return 'Helvetica-Bold';
  if (italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

/** Escapes text into a WinAnsi PDF literal string `(...)`. */
function pdfLiteral(text: string): string {
  let out = '(';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      out += '\\' + text[i];
    } else if (code >= 0x20 && code <= 0x7e) {
      out += text[i];
    } else if (code === 0x2018 || code === 0x2019) {
      out += "'";
    } else if (code === 0x201c || code === 0x201d) {
      out += '"';
    } else if (code === 0x2013 || code === 0x2014) {
      out += '-';
    } else if (code === 0x2026) {
      out += '...';
    } else if (code >= 0xa0 && code <= 0xff) {
      out += '\\' + code.toString(8).padStart(3, '0');
    } else {
      out += '?';
    }
  }
  return out + ')';
}

function pdfMatrix(m: Matrix): string {
  return `${num(m[0])} ${num(m[1])} ${num(m[2])} ${num(m[3])} ${num(m[4])} ${num(m[5])} cm`;
}

function pathOps(paths: VectorPath[]): string {
  const parts: string[] = [];
  for (const path of paths) {
    if (path.points.length < 2) continue;
    parts.push(`${num(path.points[0].x)} ${num(path.points[0].y)} m`);
    segmentsOf(path).forEach(([, c1, c2, to], i) => {
      const fromPt = path.points[i];
      const toPt = path.points[(i + 1) % path.points.length];
      if (isStraight(fromPt, toPt)) parts.push(`${num(to.x)} ${num(to.y)} l`);
      else parts.push(`${num(c1.x)} ${num(c1.y)} ${num(c2.x)} ${num(c2.y)} ${num(to.x)} ${num(to.y)} c`);
    });
    if (path.closed) parts.push('h');
  }
  return parts.join('\n');
}

function isTrueTypeBytes(bytes?: Uint8Array): bytes is Uint8Array {
  if (!bytes || bytes.length < 12) return false;
  return (
    (bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) ||
    (bytes[0] === 0x74 && bytes[1] === 0x72 && bytes[2] === 0x75 && bytes[3] === 0x65)
  );
}

/**
 * Writes a true Vector PDF 1.4 document with vector Bézier paths, clipping, ExtGState alpha,
 * linear gradient shadings, embedded JPEG image XObjects, and selectable text with embedded
 * TrueType fonts (/FontFile2) or matched standard PDF Type1 fonts.
 */
export function writeVectorPdf(pages: VectorPdfPageInput[], help: VectorPdfHelp, printOpts?: PdfPrintOptions): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  let nextObjId = 3; // 1 = Catalog, 2 = Pages

  const alloc = () => nextObjId++;
  const add = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const writeObj = (id: number, ...body: (string | Uint8Array)[]) => {
    offsets[id] = length;
    add(`${id} 0 obj\n`);
    body.forEach(add);
    add('\nendobj\n');
  };

  add('%PDF-1.4\n');
  add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Shared font registry across all pages
  const fontRegistry = new Map<string, { pdfName: string; objId: number; meta: VectorPdfFont | null; baseFont: string }>();
  const deferredObjs: { id: number; body: (string | Uint8Array)[] }[] = [];

  const getFontName = (family: string, weight: number, italic: boolean): string => {
    const meta = help.font?.(family, weight, italic) ?? null;
    const baseFont = standardPdfFontName(family, weight, italic);
    const key = meta && isTrueTypeBytes(meta.ttfBytes)
      ? `ttf:${meta.key}`
      : `std:${baseFont}`;
    const existing = fontRegistry.get(key);
    if (existing) return existing.pdfName;

    const pdfName = `F${fontRegistry.size + 1}`;
    const objId = alloc();
    if (meta && isTrueTypeBytes(meta.ttfBytes)) {
      const streamId = alloc();
      const descId = alloc();
      const cleanName = family.replace(/[^A-Za-z0-9]/g, '').slice(0, 32) || 'CustomFont';
      const widths = meta.widths && meta.widths.length === 224 ? meta.widths : Array.from({ length: 224 }, () => 560);
      const [bx0, by0, bx1, by1] = meta.bbox ?? [-200, -250, 1200, 950];
      const ascent = Math.round(meta.ascent ?? 800);
      const descent = Math.round(meta.descent ?? -200);
      const capHeight = Math.round(meta.capHeight ?? 700);
      deferredObjs.push({
        id: streamId,
        body: [`<< /Length ${meta.ttfBytes.length} /Length1 ${meta.ttfBytes.length} >>\nstream\n`, meta.ttfBytes, '\nendstream'],
      });
      deferredObjs.push({
        id: descId,
        body: [
          `<< /Type /FontDescriptor /FontName /${cleanName} /Flags 32 /FontBBox [${bx0} ${by0} ${bx1} ${by1}] /ItalicAngle ${italic ? -12 : 0} /Ascent ${ascent} /Descent ${descent} /CapHeight ${capHeight} /StemV ${weight >= 600 ? 120 : 80} /FontFile2 ${streamId} 0 R >>`,
        ],
      });
      deferredObjs.push({
        id: objId,
        body: [
          `<< /Type /Font /Subtype /TrueType /BaseFont /${cleanName} /FirstChar 32 /LastChar 255 /Widths [${widths.map((w) => Math.round(w)).join(' ')}] /FontDescriptor ${descId} 0 R /Encoding /WinAnsiEncoding >>`,
        ],
      });
      fontRegistry.set(key, { pdfName, objId, meta, baseFont: cleanName });
    } else {
      deferredObjs.push({
        id: objId,
        body: [`<< /Type /Font /Subtype /Type1 /BaseFont /${baseFont} /Encoding /WinAnsiEncoding >>`],
      });
      fontRegistry.set(key, { pdfName, objId, meta: null, baseFont });
    }
    return pdfName;
  };

  // Shared ExtGState cache (opacity quantized to 0.01)
  const gsRegistry = new Map<string, { pdfName: string; objId: number }>();
  const getGs = (alpha: number, blend: BlendMode = 'normal'): string => {
    const a = Math.max(0, Math.min(1, Math.round(alpha * 100) / 100));
    const key = `${a.toFixed(2)} ${blend}`;
    const existing = gsRegistry.get(key);
    if (existing) return existing.pdfName;
    const pdfName = `GS${gsRegistry.size + 1}`;
    const objId = alloc();
    deferredObjs.push({
      id: objId,
      body: [`<< /Type /ExtGState /ca ${num(a)} /CA ${num(a)}${blend === 'normal' ? '' : ` /BM /${PDF_BLENDS[blend]}`} >>`],
    });
    gsRegistry.set(key, { pdfName, objId });
    return pdfName;
  };

  // Shared Image XObject cache
  const imgRegistry = new Map<string, { pdfName: string; objId: number; w: number; h: number }>();
  const getImage = (imageId: string): { pdfName: string; w: number; h: number } | null => {
    const existing = imgRegistry.get(imageId);
    if (existing) return { pdfName: existing.pdfName, w: existing.w, h: existing.h };
    const data = help.image(imageId);
    if (!data) return null;
    const pdfName = `Im${imgRegistry.size + 1}`;
    const objId = alloc();
    const maskId = data.inks && data.alpha ? alloc() : 0;
    if (maskId) deferredObjs.push({ id: maskId, body: [`<< /Type /XObject /Subtype /Image /Width ${data.pixelWidth} /Height ${data.pixelHeight} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.alpha!.length} >>\nstream\n`, data.alpha!, '\nendstream'] });
    if (data.inks) deferredObjs.push({ id: objId, body: [`${INKS(data.pixelWidth, data.pixelHeight, data.inks.length)}${maskId ? ` /SMask ${maskId} 0 R` : ''} >>\nstream\n`, data.inks, '\nendstream'] });
    else deferredObjs.push({
      id: objId,
      body: [
        `<< /Type /XObject /Subtype /Image /Width ${data.pixelWidth} /Height ${data.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.jpeg.length} >>\nstream\n`,
        data.jpeg,
        '\nendstream',
      ],
    });
    imgRegistry.set(imageId, { pdfName, objId, w: data.pixelWidth, h: data.pixelHeight });
    return { pdfName, w: data.pixelWidth, h: data.pixelHeight };
  };

  const pageIds: number[] = [];
  // Pages and the groups on them all look things up in the same place.
  const resId = alloc();
  const shadings: { pdfName: string; objId: number }[] = [];
  const forms: { pdfName: string; objId: number }[] = [];
  const pictures = new Map<string, string>();
  const getPicture = (pageKey: string, key: string): { pdfName: string; box: Rect } | null => {
    const data = help.picture?.(pageKey, key);
    if (!data) return null;
    const known = pictures.get(`${pageKey} ${key}`);
    if (known) return { pdfName: known, box: data.box };
    const pdfName = `Pic${pictures.size + 1}`;
    const objId = alloc();
    const maskId = alloc();
    const head = (space: string, size: number) => `<< /Type /XObject /Subtype /Image /Width ${data.pixelWidth} /Height ${data.pixelHeight} /ColorSpace /${space} /BitsPerComponent 8 /Filter /FlateDecode /Length ${size}`;
    deferredObjs.push({ id: maskId, body: [`${head('DeviceGray', data.alpha.length)} >>\nstream\n`, data.alpha, '\nendstream'] });
    deferredObjs.push({ id: objId, body: [`${data.inks ? INKS(data.pixelWidth, data.pixelHeight, data.rgb.length) : head('DeviceRGB', data.rgb.length)} /SMask ${maskId} 0 R >>\nstream\n`, data.rgb, '\nendstream'] });
    pictures.set(`${pageKey} ${key}`, pdfName);
    forms.push({ pdfName, objId });
    return { pdfName, box: data.box };
  };

  for (const page of pages) {
    const { doc, id: rootId, bounds } = page;
    const pt = ptPerPx(doc.nodes[rootId]);
    const trimW = Math.max(1, bounds.width * pt);
    const trimH = Math.max(1, bounds.height * pt);
    const boxes = computePrintBoxes(trimW, trimH, printOpts);
    const useCmyk = printOpts?.colorSpace === 'cmyk';
    const profile = printOpts?.profile;
    const inks = (r: number, g: number, b: number): Cmyk => (profile ? inkOf(profile, r, g, b) : rgbToCmyk(r, g, b));
    const fillColorOp = (hex: string): string => {
      const [r, g, b] = hexToRgb01(hex);
      if (useCmyk) {
        const [c, m, y, k] = inks(r, g, b);
        return `${num(c)} ${num(m)} ${num(y)} ${num(k)} k`;
      }
      return `${num(r)} ${num(g)} ${num(b)} rg`;
    };
    const strokeColorOp = (hex: string): string => {
      const [r, g, b] = hexToRgb01(hex);
      if (useCmyk) {
        const [c, m, y, k] = inks(r, g, b);
        return `${num(c)} ${num(m)} ${num(y)} ${num(k)} K`;
      }
      return `${num(r)} ${num(g)} ${num(b)} RG`;
    };
    let ops: string[] = [];
    /** Draws something as one piece, so it can be see-through or mix as a whole. */
    const together = (box: Rect, alpha: number, blend: BlendMode, draw: () => void) => {
      const outside = ops;
      ops = [];
      draw();
      const bytes = enc.encode(ops.join('\n'));
      ops = outside;
      const objId = alloc();
      const pdfName = `Fm${objId}`;
      forms.push({ pdfName, objId });
      deferredObjs.push({
        id: objId,
        body: [`<< /Type /XObject /Subtype /Form /BBox [${[box.x, box.y, box.x + box.width, box.y + box.height].map(num).join(' ')}] /Group << /S /Transparency /I true${useCmyk ? ' /CS /DeviceCMYK' : ''} >> /Resources ${resId} 0 R /Length ${bytes.length} >>\nstream\n`, bytes, '\nendstream'],
      });
      ops.push('q', `/${getGs(alpha, blend)} gs`, `/${pdfName} Do`, 'Q');
    };
    const place = (key: string): boolean => {
      const pic = getPicture(rootId, key);
      if (!pic) return false;
      const { box } = pic;
      ops.push('q', `${num(box.width)} 0 0 ${num(-box.height)} ${num(box.x)} ${num(box.y + box.height)} cm`, `/${pic.pdfName} Do`, 'Q');
      return true;
    };

    const addLinearShading = (p: GradientPaint, w: number, h: number): string => {
      const stops = [...p.stops].sort((a, b) => a.offset - b.offset);
      const ends = [hexToRgb01(stops[0]?.color ?? '#000000'), hexToRgb01(stops[stops.length - 1]?.color ?? '#ffffff')];
      const [c0, c1]: number[][] = useCmyk ? ends.map((c) => inks(c[0], c[1], c[2])) : ends;
      const a = (p.angle * Math.PI) / 180;
      const half = (Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2;
      const dx = Math.sin(a) * half;
      const dy = -Math.cos(a) * half;
      const fnId = alloc();
      const shId = alloc();
      const pdfName = `Sh${shadings.length + 1}`;
      deferredObjs.push({
        id: fnId,
        body: [`<< /FunctionType 2 /Domain [0 1] /C0 [${c0.map(num).join(' ')}] /C1 [${c1.map(num).join(' ')}] /N 1 >>`],
      });
      deferredObjs.push({
        id: shId,
        body: [
          `<< /ShadingType 2 /ColorSpace /${useCmyk ? 'DeviceCMYK' : 'DeviceRGB'} /Coords [${num(w / 2 - dx)} ${num(h / 2 - dy)} ${num(w / 2 + dx)} ${num(h / 2 + dy)}] /Function ${fnId} 0 R /Extend [true true] >>`,
        ],
      });
      shadings.push({ pdfName, objId: shId });
      return pdfName;
    };

    const visible = (paints: Paint[]) => paints.filter((p) => p.visible && p.opacity > 0);

    /** Layers in a row, with the masks and clips between them. */
    const drawList = (all: DesignNode[]) => {
      for (const run of runsOf(all)) {
        if (run.kind === 'plain') { drawNode(run.node); continue; }
        if (runNeedsPicture(run, 'pdf') && place(jobKey('run', runId(run)))) continue;
        if (run.kind === 'mask') {
          if (!run.content.length) continue;
          const cut = run.masks.flatMap((m) => transformPaths(warpPaths(m, outlineOf(m)?.paths ?? []), localMatrix(m)));
          ops.push('q', pathOps(cut), run.masks.some((m) => outlineOf(m)?.evenOdd) ? 'W* n' : 'W n');
          drawList(run.content);
          ops.push('Q');
          continue;
        }
        const { base, clipped } = run;
        if (!base.visible || base.opacity <= 0) continue;
        drawNode(base);
        const o = outlineOf(base);
        if (!o) continue;
        ops.push('q', pathOps(transformPaths(warpPaths(base, o.paths), localMatrix(base))), o.evenOdd ? 'W* n' : 'W n');
        for (const k of clipped) drawNode({ ...k, opacity: k.opacity * base.opacity });
        ops.push('Q');
      }
    };

    const drawNode = (n: DesignNode) => {
      if (!n.visible || n.opacity <= 0) return;
      const kids = hasChildren(n) && !n.booleanOp ? childrenOf(doc.nodes, n.id) : [];
      const layers = visible(n.fills);
      const strokesToo = visible(n.strokes).length > 0 && n.strokeWidth > 0;
      const mixes = layers.some((p) => p.blendMode && p.blendMode !== 'normal');
      const loose = n.opacity < 1 || n.blendMode !== 'normal';
      ops.push('q');
      ops.push(pdfMatrix(localMatrix(n)));
      if (mixes || (loose && (kids.length > 0 || layers.length + (strokesToo ? 1 : 0) > 1 || n.type === 'text' || needsPicture(doc, n, 'pdf') !== null))) {
        together(visualBox(doc.nodes, n), n.opacity, n.blendMode, () => paintNode(n, kids, 1, 'normal'));
      } else paintNode(n, kids, n.opacity, n.blendMode);
      ops.push('Q');
    };

    const paintNode = (n: DesignNode, kids: DesignNode[], alpha: number, layerBlend: BlendMode) => {
      const isBoolGroup = n.type === 'group' && Boolean(n.booleanOp);
      const gsFor = (p: { opacity: number; blendMode?: BlendMode }) => getGs(alpha * p.opacity, p.blendMode ?? layerBlend);
      const flat: { paths: VectorPath[]; evenOdd: boolean } | null = isBoolGroup
        ? (help.booleanOutline?.(doc, n) ?? null)
        : (n.type !== 'text' && n.type !== 'group' ? outlineOf(n) : null);
      const shapeOutline = flat && { ...flat, paths: warpPaths(n, flat.paths) };
      const kind = needsPicture(doc, n, 'pdf');
      const drawn = kind ? place(jobKey(kind, n.id)) : false;
      if (drawn && n.type === 'text') hiddenWords(n);
      if (drawn && (kind === 'all' || !kids.length)) return;

      if (!drawn && shapeOutline && shapeOutline.paths.length) {
        for (const area of areasOf(n)?.map((a) => ({ ...a, paths: warpPaths(n, a.paths) })) ?? [{ ...shapeOutline, fills: undefined }]) {
          const dOps = pathOps(area.paths);
          const shapeOutline = area;
          if (!dOps) continue;
          // Fills
          for (const p of visible(area.fills ?? n.fills)) {
            if (p.type === 'solid') {
              ops.push('q', `/${gsFor(p)} gs`, fillColorOp(p.color), dOps, shapeOutline.evenOdd ? 'f*' : 'f', 'Q');
            } else if (p.type === 'linear') {
              const sh = addLinearShading(p, n.width, n.height);
              ops.push('q', `/${gsFor(p)} gs`, dOps, shapeOutline.evenOdd ? 'W* n' : 'W n', `/${sh} sh`, 'Q');
            } else if (p.type === 'radial' || p.type === 'angular' || p.type === 'diamond') {
              ops.push('q', `/${gsFor(p)} gs`, fillColorOp(p.stops[0]?.color ?? '#888888'), dOps, shapeOutline.evenOdd ? 'f*' : 'f', 'Q');
            } else if (p.type === 'image') {
              const img = getImage(p.imageId);
              if (img) {
                const box = help.imageBox(p, img.w, img.h, n.width, n.height);
                // Flip image Y back upright inside our flipped page space
                ops.push(
                  'q',
                  `/${gsFor(p)} gs`,
                  dOps,
                  shapeOutline.evenOdd ? 'W* n' : 'W n',
                  ...(p.flipX || p.flipY ? [`${p.flipX ? -1 : 1} 0 0 ${p.flipY ? -1 : 1} ${num(p.flipX ? box.x * 2 + box.width : 0)} ${num(p.flipY ? box.y * 2 + box.height : 0)} cm`] : []),
                  `${num(box.width)} 0 0 ${num(-box.height)} ${num(box.x)} ${num(box.y + box.height)} cm`,
                  `/${img.pdfName} Do`,
                  'Q',
                );
              }
            }
          }
        }
      } else if (!drawn && n.type === 'text' && n.textStyle) {
        const s = n.textStyle;
        const fills = visible(n.fills);
        const solidFill = fills.find((f): f is Extract<Paint, { type: 'solid' }> => f.type === 'solid')
          ?? fills.find((f): f is GradientPaint => f.type === 'linear' || f.type === 'radial' || f.type === 'angular' || f.type === 'diamond');
        if (solidFill) {
          const hex = solidFill.type === 'solid' ? solidFill.color : (solidFill.stops[0]?.color ?? '#16161A');
          const fName = getFontName(s.fontFamily, s.fontWeight, s.italic);
          const pAlpha = alpha * solidFill.opacity;
          const shapes = help.letters?.(rootId, n.id);
          const curve = isOnPath(n) ? resolveTextPathInLocalSpace(doc.nodes, n) : null;
          if (shapes) {
            for (const part of shapes) ops.push('q', `/${getGs(pAlpha, layerBlend)} gs`, fillColorOp(part.color ?? hex), pathOps(part.paths), 'f', 'Q');
            hiddenWords(n);
          } else if (curve && n.textPath) {
            const raw = applyTextCase((n.text ?? '').replace(/\r?\n/g, ' '), s.textCase);
            const chars = splitGraphemes(raw);
            const poly = buildPathPolyline(curve);
            const estW = chars.map((ch) => (ch.trim() ? s.fontSize * 0.56 : s.fontSize * 0.3));
            const placed = layoutCharsOnPath(poly, estW, s.letterSpacing, n.textPath);
            ops.push('q', `/${getGs(pAlpha, layerBlend)} gs`, fillColorOp(hex), 'BT', `/${fName} ${num(s.fontSize)} Tf`);
            for (let i = 0; i < chars.length; i++) {
              const pt = placed[i];
              if (!pt?.visible) continue;
              const cos = Math.cos(pt.angle);
              const sin = Math.sin(pt.angle);
              ops.push(`${num(cos)} ${num(sin)} ${num(sin)} ${num(-cos)} ${num(pt.x)} ${num(pt.y)} Tm ${pdfLiteral(chars[i])} Tj`);
            }
            ops.push('ET', 'Q');
          } else {
            const lines = help.lines(n);
            const fallbackLines: TextLine[] = lines.length
              ? lines
              : (n.text ?? '').split('\n').map((t, idx) => ({
                  text: applyTextCase(t, s.vertical ? 'none' : s.textCase),
                  start: 0,
                  x: 0,
                  baseline: s.fontSize * (idx * s.lineHeight + 0.85),
                })).filter((l) => l.text);
            if (fallbackLines.length) {
              ops.push('q', `/${getGs(pAlpha, layerBlend)} gs`, fillColorOp(hex), 'BT', `/${fName} ${num(s.fontSize)} Tf`);
              if (s.letterSpacing) ops.push(`${num(s.letterSpacing)} Tc`);
              for (const line of fallbackLines) {
                ops.push(`1 0 0 -1 ${num(line.x)} ${num(line.baseline)} Tm`);
                if (!s.openType?.smallCaps) ops.push(`${pdfLiteral(line.text)} Tj`);
                else for (const run of smallCapsRuns(line.text)) {
                  ops.push(`/${fName} ${num(s.fontSize * (run.small ? SMALL_CAP_SCALE : 1))} Tf ${pdfLiteral(run.text)} Tj`);
                }
              }
              ops.push('ET', 'Q');
            }
          }
        }
      }

      // Children (clipped if frame has clip)
      if (kids.length) {
        ops.push('q');
        if (n.clip && shapeOutline?.paths.length) {
          const clipD = pathOps(shapeOutline.paths);
          if (clipD) ops.push(clipD, shapeOutline.evenOdd ? 'W* n' : 'W n');
        }
        drawList(kids);
        ops.push('Q');
      }

      // Strokes on top of children (matches CanvasKit & SVG)
      if (shapeOutline && shapeOutline.paths.length) {
        const strokePaints = visible(n.strokes).filter((p): p is Extract<Paint, { type: 'solid' }> => p.type === 'solid');
        const sides = (n.type === 'rectangle' || n.type === 'frame') ? n.strokeSides : undefined;
        const hasPerSide = Boolean(sides && sides.some((w) => w > 0));
        if (strokePaints.length && (hasPerSide || n.strokeWidth > 0)) {
          if (hasPerSide && sides) {
            const [t, rSide, bSide, lSide] = sides.map((v) => Math.max(0, v));
            const outScale = n.strokeAlign === 'inside' ? 0 : n.strokeAlign === 'center' ? 0.5 : 1;
            const inScale = 1 - outScale;
            const ox = -lSide * outScale;
            const oy = -t * outScale;
            const ow = n.width + (lSide + rSide) * outScale;
            const oh = n.height + (t + bSide) * outScale;
            const ix = lSide * inScale;
            const iy = t * inScale;
            const iw = Math.max(0, n.width - (lSide + rSide) * inScale);
            const ih = Math.max(0, n.height - (t + bSide) * inScale);
            for (const sp of strokePaints) {
              ops.push(
                'q',
                `/${gsFor(sp)} gs`,
                fillColorOp(sp.color),
                `${num(ox)} ${num(oy)} ${num(ow)} ${num(oh)} re`,
                `${num(ix)} ${num(iy)} ${num(iw)} ${num(ih)} re`,
                'f*',
                'Q',
              );
            }
          } else if (hasWidths(n)) {
            for (const sp of strokePaints) ops.push('q', `/${gsFor(sp)} gs`, fillColorOp(sp.color), pathOps(widthOutline(n)), 'f', 'Q');
          } else {
            const dOps = pathOps(n.vector?.network ? warpPaths(n, linesOf(n)!.paths) : shapeOutline.paths);
            if (dOps) {
              const cap = { butt: 0, round: 1, square: 2 }[n.strokeCap ?? (n.type === 'vector' ? 'round' : 'butt')];
              const join = { miter: 0, round: 1, bevel: 2 }[n.strokeJoin ?? (n.type === 'vector' ? 'round' : 'miter')];
              const open = n.type === 'line' || !!n.vector?.paths.some((p) => !p.closed);
              const center = n.strokeAlign === 'center' || open;
              // PDF strokes sit on the line: draw them twice as wide and keep the right half.
              const reach = n.strokeWidth * 3 + Math.max(n.width, n.height);
              const half = center ? [] : n.strokeAlign === 'inside' ? [dOps, shapeOutline.evenOdd ? 'W* n' : 'W n']
                : [`${num(-reach)} ${num(-reach)} ${num(n.width + reach * 2)} ${num(n.height + reach * 2)} re`, dOps, 'W* n'];
              for (const sp of strokePaints) {
                ops.push(
                  'q',
                  `/${gsFor(sp)} gs`,
                  ...half,
                  strokeColorOp(sp.color),
                  `${num(center ? n.strokeWidth : n.strokeWidth * 2)} w`,
                  `${cap} J`,
                  `${join} j`,
                  ...(n.strokeDash > 0 ? [`[${num(n.strokeDash)} ${num(n.strokeDash)}] 0 d`] : []),
                  dOps,
                  'S',
                  'Q',
                );
              }
            }
          }
        }
      }
    };

    /** Text that can be selected and searched but isn't drawn. */
    const hiddenWords = (n: DesignNode) => {
      const s = n.textStyle!;
      const lines = help.lines(n);
      if (!lines.length) return;
      ops.push('q', 'BT', `/${getFontName(s.fontFamily, s.fontWeight, s.italic)} ${num(s.fontSize)} Tf`, '3 Tr');
      for (const line of lines) ops.push(`1 0 0 -1 ${num(line.x)} ${num(line.baseline)} Tm ${pdfLiteral(line.text)} Tj`);
      ops.push('ET', 'Q');
    };

    const root = doc.nodes[rootId];
    if (root) {
      const [bx0, by0, bx1, by1] = boxes.bleedBox;
      const [tx0, ty0] = boxes.trimBox;
      ops.push('q');
      ops.push(`${num(bx0)} ${num(by0)} ${num(bx1 - bx0)} ${num(by1 - by0)} re W n`);
      ops.push(`${pt} 0 0 ${-pt} ${num(tx0)} ${num(ty0 + trimH)} cm`);
      ops.push(`1 0 0 1 ${num(-bounds.x)} ${num(-bounds.y)} cm`);
      const whole = pageIsPicture(doc, rootId) ? getPicture(rootId, 'page') : null;
      if (!whole) ops.push(pdfMatrix(worldMatrix(doc.nodes, root.parentId)));
      if (whole) place('page');
      else drawNode({ ...root, visible: true });
      ops.push('Q');
    }
    if (printOpts?.cropMarks) ops.push(cropMarkOps(boxes));

    const content = ops.join('\n');
    const contentId = alloc();
    const pageId = alloc();
    pageIds.push(pageId);

    const boxesStr = (printOpts?.bleedMm || printOpts?.cropMarks)
      ? ` /BleedBox [${boxes.bleedBox.map(num).join(' ')}] /TrimBox [${boxes.trimBox.map(num).join(' ')}]`
      : '';

    const contentBytes = enc.encode(content);
    deferredObjs.push({
      id: contentId,
      body: [`<< /Length ${contentBytes.length} >>\nstream\n`, contentBytes, '\nendstream'],
    });
    deferredObjs.push({
      id: pageId,
      body: [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(boxes.mediaW)} ${num(boxes.mediaH)}]${boxesStr}${useCmyk ? ' /Group << /S /Transparency /CS /DeviceCMYK >>' : ''} /Resources ${resId} 0 R /Contents ${contentId} 0 R >>`,
      ],
    });
  }

  const fontDict = fontRegistry.size
    ? `/Font << ${[...fontRegistry.values()].map((f) => `/${f.pdfName} ${f.objId} 0 R`).join(' ')} >>`
    : '';
  const gsDict = gsRegistry.size
    ? `/ExtGState << ${[...gsRegistry.values()].map((g) => `/${g.pdfName} ${g.objId} 0 R`).join(' ')} >>`
    : '';
  const xobjDict = imgRegistry.size || forms.length
    ? `/XObject << ${[...imgRegistry.values(), ...forms].map((im) => `/${im.pdfName} ${im.objId} 0 R`).join(' ')} >>`
    : '';
  const shDict = shadings.length
    ? `/Shading << ${shadings.map((s) => `/${s.pdfName} ${s.objId} 0 R`).join(' ')} >>`
    : '';
  const resources = `<< ${[fontDict, gsDict, xobjDict, shDict].filter(Boolean).join(' ')} >>`;
  deferredObjs.push({ id: resId, body: [resources] });

  const target = printOpts?.colorSpace === 'cmyk' ? printOpts.profile : undefined;
  const profileId = target ? alloc() : 0;
  if (target) deferredObjs.push({ id: profileId, body: [`<< /N 4 /Alternate /DeviceCMYK /Length ${target.bytes.length} >>\nstream\n`, target.bytes, '\nendstream'] });
  writeObj(1, `<< /Type /Catalog /Pages 2 0 R${target ? ` ${intentOf(target, profileId)}` : ''} >>`);
  writeObj(2, `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`);

  deferredObjs.sort((a, b) => a.id - b.id);
  for (const obj of deferredObjs) {
    writeObj(obj.id, ...obj.body);
  }

  const start = length;
  const total = nextObjId;
  add(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let id = 1; id < total; id++) {
    add(`${String(offsets[id] ?? 0).padStart(10, '0')} 00000 n \n`);
  }
  add(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Writes a raster PDF with one JPEG picture per page (fallback option, supporting print bleed & crop marks). */
export function writePdf(pages: PdfPage[], printOpts?: PdfPrintOptions): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const add = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? text.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, ...body: (string | Uint8Array)[]) => {
    offsets[id] = length;
    add(`${id} 0 obj\n`);
    body.forEach(add);
    add('\nendobj\n');
  };
  const n = (v: number) => String(Math.round(v * 100) / 100);
  add('%PDF-1.4\n');
  add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // Marks the file as binary.
  const target = printOpts?.colorSpace === 'cmyk' ? printOpts.profile : undefined;
  const total = 3 + pages.length * 3 + (target ? 1 : 0);
  object(1, `<< /Type /Catalog /Pages 2 0 R${target ? ` ${intentOf(target, total - 1)}` : ''} >>`);
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach((p, i) => {
    const id = 3 + i * 3;
    const boxes = computePrintBoxes(p.width, p.height, printOpts);
    const [bx0, by0, bx1, by1] = boxes.bleedBox;
    const drawParts = [`q ${n(bx1 - bx0)} 0 0 ${n(by1 - by0)} ${n(bx0)} ${n(by0)} cm /Im Do Q`];
    if (printOpts?.cropMarks) drawParts.push(cropMarkOps(boxes));
    const draw = drawParts.join('\n');
    const boxesStr = (printOpts?.bleedMm || printOpts?.cropMarks)
      ? ` /BleedBox [${boxes.bleedBox.map(n).join(' ')}] /TrimBox [${boxes.trimBox.map(n).join(' ')}]`
      : '';
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(boxes.mediaW)} ${n(boxes.mediaH)}]${boxesStr} /Resources << /XObject << /Im ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    if (p.inks) object(id + 2, `${INKS(p.pixelWidth, p.pixelHeight, p.inks.length)} >>\nstream\n`, p.inks, '\nendstream');
    else object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${p.pixelWidth} /Height ${p.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, '\nendstream');
  });
  if (target) object(total - 1, `<< /N 4 /Alternate /DeviceCMYK /Length ${target.bytes.length} >>\nstream\n`, target.bytes, '\nendstream');
  const start = length;
  add(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let id = 1; id < total; id++) add(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
