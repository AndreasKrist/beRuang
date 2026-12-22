import type { ImageFit } from './types.ts';

/**
 * Pure TypeScript SVG parsing helpers for text layers and embedded/linked images (3.10).
 * Zero DOM/CanvasKit dependencies so unit tests can verify round-trips directly in Node.
 */

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

/** Accepts safe data:image/* base64 URIs or https:// URLs; rejects scripts/SVG-in-image/file URLs. */
export function sanitizeSvgImageHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return trimmed.replace(/\s+/g, '');
  if (/^https:\/\/[^\s"'<>]+$/i.test(trimmed)) return trimmed;
  return null;
}

/** Reads an embedded picture. Fetching a `data:` address is blocked by the security policy, and isn't needed. */
export function dataImageToBlob(href: string): Blob | null {
  const m = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(href);
  if (!m) return null;
  try {
    const raw = atob(m[2]);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Blob([bytes], { type: m[1].toLowerCase().replace('image/jpg', 'image/jpeg') });
  } catch {
    return null;
  }
}

/** The part of an XML element that reading text needs. */
export interface SvgTextSource {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<SvgTextSource>;
  getAttribute?: (name: string) => string | null;
}

/**
 * All words of a `<text>`, in order: those directly inside it as well as those in (nested) `<tspan>`s.
 * A piece that is moved to another line starts a new line. Also says where the first word is placed.
 */
export function readSvgText(text: SvgTextSource, preserve = false): { content: string; x: string | null; y: string | null } {
  const { content, x, y } = readSvgPieces(text, preserve);
  return { content, x, y };
}

/** The same, and which words came from which `<tspan>`: `path` is the elements they are in, outermost first. */
export function readSvgPieces(text: SvgTextSource, preserve = false): { content: string; x: string | null; y: string | null; pieces: { start: number; end: number; path: SvgTextSource[] }[] } {
  let content = '';
  const pieces: { start: number; end: number; path: SvgTextSource[] }[] = [];
  let x: string | null = null;
  let y: string | null = null;
  let lineY: string | null = null;
  const read = (el: SvgTextSource, path: SvgTextSource[]): void => {
    const own = (name: string) => el.getAttribute?.(name)?.trim().split(/[\s,]+/)[0] || null;
    const [atX, atY, down] = [own('x'), own('y'), own('dy')];
    const moved = (atY !== null && lineY !== null && atY !== lineY) || (down !== null && Math.abs(parseFloat(down)) > 0.5 && atX !== null);
    if (moved && content.trim()) content = `${content.replace(/ +$/, '')}\n`;
    if (atY !== null) lineY = atY;
    if (!content.trim()) {
      x = atX ?? x;
      y = atY ?? y;
    }
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3 || child.nodeType === 4) {
        const raw = (child.textContent ?? '').replace(/\r\n?/g, '\n');
        // As in a web page: line breaks and rows of spaces in the file are one space.
        const words = preserve ? raw.replace(/\n/g, ' ') : raw.replace(/\s+/g, ' ');
        const start = content.length;
        content += !preserve && /(^|[\s])$/.test(content) ? words.replace(/^ /, '') : words;
        if (content.length > start) pieces.push({ start, end: content.length, path });
      } else if (child.nodeType === 1 && /^(svg:)?(tspan|a|textpath)$/i.test(child.nodeName)) read(child, [...path, child]);
    }
  };
  read(text, []);
  if (preserve) return { content, x, y, pieces };
  const cut = content.length - content.trimStart().length;
  const trimmed = content.trim();
  return { content: trimmed, x, y, pieces: pieces.map((p) => ({ ...p, start: Math.max(0, p.start - cut), end: Math.min(trimmed.length, p.end - cut) })).filter((p) => p.end > p.start) };
}

/** Extracts the primary font family from an SVG `font-family` attribute/style value. */
export function parseSvgFontFamily(raw: string | undefined): string {
  if (!raw) return 'Inter';
  const first = raw.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '').trim();
  if (!first || /^(sans-serif|serif|monospace|cursive|fantasy|system-ui)$/i.test(first)) return 'Inter';
  return first.slice(0, 80);
}

/** Parses an SVG `font-weight` attribute/style value into a numeric weight (100..900). */
export function parseSvgFontWeight(raw: string | undefined): number {
  if (!raw) return 400;
  const low = raw.trim().toLowerCase();
  if (low === 'bold' || low === 'bolder') return 700;
  if (low === 'normal') return 400;
  if (low === 'lighter') return 300;
  const n = parseInt(low, 10);
  if (Number.isFinite(n)) return Math.min(900, Math.max(100, Math.round(n / 100) * 100 || 400));
  return 400;
}

export function parseSvgTextAlign(anchor: string | undefined): 'left' | 'center' | 'right' {
  const low = (anchor ?? '').trim().toLowerCase();
  if (low === 'middle') return 'center';
  if (low === 'end') return 'right';
  return 'left';
}

export function parseSvgImageFit(preserveAspectRatio: string | null | undefined): ImageFit {
  const low = (preserveAspectRatio ?? '').trim().toLowerCase();
  if (low === 'none') return 'stretch';
  if (low.includes('slice')) return 'fill';
  return 'fit';
}

/** Extracts `<text>` and `<image>` metadata directly from raw SVG text (for Node round-trip verification). */
export function inspectSvgTextAndImages(svgText: string): {
  texts: { content: string; fontFamily: string; fontSize: number; fontWeight: number; italic: boolean }[];
  images: { href: string; width: number; height: number; fit: ImageFit }[];
} {
  const texts: { content: string; fontFamily: string; fontSize: number; fontWeight: number; italic: boolean }[] = [];
  const images: { href: string; width: number; height: number; fit: ImageFit }[] = [];
  const attr = (tag: string, name: string): string | undefined => {
    const m = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag);
    return m?.[1];
  };
  const decode = (s: string) => s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

  for (const m of svgText.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
    const attrs = m[1];
    const body = m[2];
    const tspans = [...body.matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/gi)];
    let content = '';
    if (tspans.length) {
      let lastY: string | undefined;
      for (const ts of tspans) {
        const y = attr(ts[1], 'y');
        const piece = decode(ts[2].replace(/<[^>]+>/g, ''));
        if (content && y !== undefined && y !== lastY) content += '\n';
        content += piece;
        if (y !== undefined) lastY = y;
      }
    } else {
      content = decode(body.replace(/<[^>]+>/g, ''));
    }
    content = content.trim();
    if (!content) continue;
    texts.push({
      content,
      fontFamily: parseSvgFontFamily(attr(attrs, 'font-family')),
      fontSize: parseFloat(attr(attrs, 'font-size') ?? '16') || 16,
      fontWeight: parseSvgFontWeight(attr(attrs, 'font-weight')),
      italic: /italic|oblique/i.test(attr(attrs, 'font-style') ?? ''),
    });
  }

  for (const m of svgText.matchAll(/<image\b([^>]*)\/?>/gi)) {
    const attrs = m[1];
    const href = sanitizeSvgImageHref(attr(attrs, 'href') ?? attr(attrs, 'xlink:href'));
    if (!href) continue;
    images.push({
      href,
      width: parseFloat(attr(attrs, 'width') ?? '0') || 0,
      height: parseFloat(attr(attrs, 'height') ?? '0') || 0,
      fit: parseSvgImageFit(attr(attrs, 'preserveAspectRatio')),
    });
  }

  return { texts, images };
}
