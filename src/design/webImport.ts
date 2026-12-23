import type { Edit } from './model/document';
import type { DesignDocument, DesignImage, Point } from './model/types';
import { addWeb, lineHeightOf, type Css, type WebItem, type WebSkipList, type WebSkipped, type WebText } from './model/webLayers';
import { loadLinkedImage, placeSvg, readColor, readSvg } from './engine/svgImport';
import { dataImageToBlob } from './model/svgImportHelpers';

/*
 * Reads a pasted page. It is shown, off the screen, in a frame that can't run scripts, send forms or open
 * anything, and that may only load pictures over https. Everything that could do more is taken out before that
 * as well. The browser does the layout; what it came out as is measured and becomes layers.
 */

const MOST = 4000;
export const MOST_HTML = 3_000_000;
/** What the page inside may load, on top of what our own page allows. */
const POLICY = "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'";
const NEVER = 'script, noscript, template, base, meta, object, embed, applet, iframe, frame, frameset, portal, audio, link';

/** Takes out whatever could run, load or send something. Works on a document that isn't shown anywhere. */
export function cleanPage(html: string): { html: string; title: string; skipped: WebSkipList } {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const skipped: WebSkipList = {};
  const skip = (why: WebSkipped) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  for (const el of page.querySelectorAll(NEVER)) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script') skip('webScript');
    else if (tag === 'link' && /stylesheet/i.test(el.getAttribute('rel') ?? '')) skip('webStyle');
    else if (/^(iframe|object|embed|frame|audio|applet|portal)$/.test(tag)) skip('webEmbed');
    el.remove();
  }
  for (const style of page.querySelectorAll('style')) style.textContent = (style.textContent ?? '').replace(/@import\b[^;]*;?/gi, () => { skip('webStyle'); return ''; });
  for (const el of page.querySelectorAll('*')) {
    for (const { name, value } of [...el.attributes]) {
      const key = name.toLowerCase();
      const address = value.replace(/[\u0000-\u0020]/g, '').toLowerCase();
      if (key.startsWith('on') || ['srcdoc', 'srcset', 'action', 'formaction', 'ping', 'background', 'loading', 'autofocus'].includes(key)) el.removeAttribute(name);
      else if (/^(href|xlink:href|src|poster)$/.test(key)) {
        const picture = /^(https:|data:image\/)/.test(address);
        const inside = address.startsWith('#') && key !== 'src';
        if (picture && (key === 'src' || key === 'poster' || el.tagName.toLowerCase() === 'image')) continue;
        if (!inside) { if (el.tagName === 'IMG' && address) skip('webImage'); if (el.tagName === 'A' && key === 'href') el.setAttribute(name, '#'); else el.removeAttribute(name); }
      }
    }
  }
  const meta = page.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = POLICY;
  page.head.prepend(meta);
  const still = page.createElement('style');
  still.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}';
  page.head.append(still);
  return { html: `<!doctype html>${page.documentElement.outerHTML}`, title: (page.title || page.querySelector('h1')?.textContent || '').trim().slice(0, 80), skipped };
}

const KEEP = [
  'display', 'position', 'z-index', 'opacity', 'mix-blend-mode', 'filter', 'backdrop-filter', 'overflow-x', 'overflow-y', 'box-shadow', 'text-shadow', 'object-fit',
  'background-color', 'background-image', 'background-size', 'flex-direction', 'flex-wrap', 'flex-grow', 'justify-content', 'align-items', 'column-gap', 'row-gap', 'grid-template-columns',
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'line-height', 'text-align', 'text-transform', 'text-decoration-line', 'white-space', 'list-style-type',
  ...['top', 'right', 'bottom', 'left'].flatMap((s) => [`padding-${s}`, `border-${s}-width`, `border-${s}-style`, `border-${s}-color`]),
  ...['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((c) => `border-${c}-radius`),
];
const LETTERS = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-decoration-line'];

/** Measures a page that is laid out in a frame. */
function measurePage(page: Document, width: number, skipped: WebSkipList): WebItem {
  const view = page.defaultView!;
  const skip = (why: WebSkipped) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  let count = 0;
  const looks = new Map<Element, CSSStyleDeclaration>();
  const style = (el: Element): CSSStyleDeclaration => { let s = looks.get(el); if (!s) looks.set(el, s = view.getComputedStyle(el)); return s; };
  const read = (el: Element, keys = KEEP): Css => { const s = style(el); return Object.fromEntries(keys.map((k) => [k, s.getPropertyValue(k)])); };
  const nameOf = (el: Element): string => (el.getAttribute('aria-label') || el.id || (typeof el.className === 'string' && el.className.split(/\s+/)[0]) || el.tagName.toLowerCase()).slice(0, 60);
  const shows = (s: CSSStyleDeclaration): boolean => (readColor(s.backgroundColor, '#000')?.alpha ?? 0) > 0 || s.backgroundImage !== 'none' || s.boxShadow !== 'none' || ['Top', 'Right', 'Bottom', 'Left'].some((k) => parseFloat(s[`border${k}Width` as 'borderTopWidth']) > 0 && s[`border${k}Style` as 'borderTopStyle'] !== 'none');
  const REPLACED = /^(img|svg|video|canvas|input|textarea|select|button|progress|meter|picture|hr)$/i;
  /** Goes along in a line of text without a box of its own. */
  const inLine = (n: Node): boolean => {
    if (n.nodeType === Node.TEXT_NODE) return true;
    if (!(n instanceof view.Element) && n.nodeType !== Node.ELEMENT_NODE) return false;
    const el = n as Element;
    if (el.tagName === 'BR') return true;
    const s = style(el);
    return s.display === 'inline' && s.position === 'static' && !REPLACED.test(el.tagName) && !shows(s) && [...el.childNodes].every((k) => k.nodeType === Node.COMMENT_NODE || inLine(k));
  };
  /** The room an element in a line of text keeps to its left and right. */
  const room = (el: Element, side: 'Left' | 'Right'): number => { const s = style(el); return (parseFloat(s[`margin${side}`]) || 0) + (parseFloat(s[`padding${side}`]) || 0); };
  const spaced = (n: Node): boolean => n.nodeType === Node.ELEMENT_NODE && (Math.abs(room(n as Element, 'Left')) > 0.5 || Math.abs(room(n as Element, 'Right')) > 0.5 || [...n.childNodes].some(spaced));
  const isBlank = (n: Node): boolean => n.nodeType === Node.TEXT_NODE && !(n.textContent ?? '').trim();
  /** Where the letters are, without the room around them. */
  const lettersAt = (nodes: Node[]): DOMRect[] => nodes.flatMap((n) => {
    if (n.nodeType !== Node.TEXT_NODE) return lettersAt([...n.childNodes]);
    const range = page.createRange();
    range.selectNodeContents(n);
    return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  });
  // Rectangles on one line overlap in height; a new line starts below the middle of the last one.
  const rowsOf = (rects: DOMRect[]): { top: number; bottom: number }[] => {
    const rows: { top: number; bottom: number }[] = [];
    for (const r of [...rects].sort((a, b) => a.top - b.top)) { const last = rows[rows.length - 1]; if (last && r.top < (last.top + last.bottom) / 2) { last.bottom = Math.max(last.bottom, r.bottom); } else rows.push({ top: r.top, bottom: r.bottom }); }
    return rows;
  };
  /** Links next to each other, with room between them that isn't a space: each is a thing of its own, unless it runs over the end of a line. */
  const apart = (nodes: Node[]): Element[] | null => {
    const things = nodes.filter((n) => !isBlank(n) && (n as Element).tagName !== 'BR');
    return things.some(spaced) && things.every((n) => n.nodeType === Node.ELEMENT_NODE && (rowsOf(lettersAt([n])).length < 2 || [...n.childNodes].some(spaced))) ? things as Element[] : null;
  };

  const textOf = (nodes: Node[], parent: Element): WebItem | null => {
    const css = read(parent);
    let content = '';
    const runs: WebText['runs'] = [];
    // Room between words that stay in one text becomes a space as wide as it was.
    let gap = 0;
    const add = (n: Node, around: Element) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const s = style(around);
        let t = n.textContent ?? '';
        if (!/pre/.test(s.whiteSpace)) { t = t.replace(/[\t\n\f\r ]+/g, ' '); if (!content || /[\s]$/.test(content)) t = t.replace(/^ /, ''); }
        if (!t) return;
        if (gap > 0.5 && content && !content.endsWith('\n')) {
          content += '\u00a0';
          runs.push({ start: content.length - 1, end: content.length, css: { ...read(parent, LETTERS), 'letter-spacing': `${gap - parseFloat(style(parent).fontSize) * 0.28}px` } });
        }
        gap = 0;
        const start = content.length;
        content += t;
        if (around !== parent) runs.push({ start, end: content.length, css: read(around, LETTERS) });
      } else if ((n as Element).tagName === 'BR') content = `${content.replace(/ $/, '')}\n`;
      else if (n.nodeType === Node.ELEMENT_NODE) { gap += room(n as Element, 'Left'); n.childNodes.forEach((k) => add(k, n as Element)); gap += room(n as Element, 'Right'); }
    };
    nodes.forEach((n) => add(n, parent));
    const end = content.replace(/\s+$/, '').length;
    if (!end) return null;
    content = content.slice(0, end);
    const rects = lettersAt(nodes);
    if (!rects.length) return null;
    const tall = lineHeightOf(css);
    const rows = rowsOf(rects);
    const left = Math.min(...rects.map((r) => r.left));
    const right = Math.max(...rects.map((r) => r.right));
    const s = style(parent);
    const box = parent.getBoundingClientRect();
    const inner = { left: box.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth), right: box.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth) };
    const several = rows.length > 1;
    // Text over several lines keeps the room it had to wrap in.
    const wide = several && s.display !== 'inline' && !/flex|grid/.test(s.display);
    const x = wide ? inner.left : left;
    const top = (rows[0].top + rows[0].bottom) / 2 - tall / 2;
    count++;
    return { name: '', tag: 'text', x, y: top, width: Math.max(1, (wide ? inner.right : right) - x), height: tall * rows.length, css: { position: 'static' }, text: { content, runs: runs.filter((r) => r.start < end).map((r) => ({ ...r, end: Math.min(r.end, end) })), css, lines: rows.length }, kids: [] };
  };
  /** Words a field shows, which are not in the page as text. */
  const fieldText = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): WebItem | null => {
    const words = el instanceof view.HTMLSelectElement || el.tagName === 'SELECT' ? (el as HTMLSelectElement).selectedOptions[0]?.text ?? '' : (el as HTMLInputElement).value || (el as HTMLInputElement).placeholder || '';
    if (!words.trim() || /^(checkbox|radio|range|color|file|hidden|image)$/.test((el as HTMLInputElement).type)) return null;
    const css = read(el);
    const box = el.getBoundingClientRect();
    const s = style(el);
    const tall = lineHeightOf(css);
    const area = el.tagName === 'TEXTAREA';
    const shown = (el as HTMLInputElement).type === 'password' ? '•'.repeat(words.length) : words;
    const faint = !(el as HTMLInputElement).value && el.tagName !== 'SELECT';
    return { name: '', tag: 'text', x: box.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth), y: area ? box.top + parseFloat(s.paddingTop) + parseFloat(s.borderTopWidth) : box.top + (box.height - tall) / 2, width: Math.max(1, box.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)), height: tall, css: { position: 'static' }, text: { content: shown, runs: [], css: { ...css, ...(faint ? { color: 'rgb(117, 117, 117)' } : {}), 'text-align': /button|submit|reset/.test((el as HTMLInputElement).type) ? 'center' : css['text-align'] }, lines: 1 }, kids: [] };
  };

  const visit = (el: Element, depth: number): WebItem | null => {
    if (count >= MOST || depth > 80) { skip('webMany'); return null; }
    const s = style(el);
    if (s.display === 'none' || s.visibility === 'collapse') return null;
    const tag = el.tagName.toLowerCase();
    let rotation = 0;
    if (s.transform !== 'none' && tag !== 'svg') {
      const m = /^matrix\(([^)]+)\)$/.exec(s.transform)?.[1].split(',').map(Number);
      const even = !!m && Math.abs(m[0] - m[3]) < 0.01 && Math.abs(m[1] + m[2]) < 0.01 && Math.abs(Math.hypot(m[0], m[1]) - 1) < 0.01;
      if (m && even) {
        // Measured lying flat, and turned again as a layer.
        rotation = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
        if (Math.abs(rotation) > 0.05) (el as HTMLElement).style.setProperty('transform', `translate(${m[4]}px, ${m[5]}px)`, 'important'); else rotation = 0;
      } else skip('webTransform');
    }
    const box = el.getBoundingClientRect();
    const css = read(el);
    if (s.visibility === 'hidden') for (const k of ['background-color', 'background-image', 'box-shadow', ...['top', 'right', 'bottom', 'left'].map((x) => `border-${x}-style`)]) css[k] = 'none';
    const item: WebItem = { name: nameOf(el), tag, x: box.left, y: box.top, width: box.width, height: box.height, ...(rotation ? { rotation } : {}), css, kids: [] };
    for (const side of ['::before', '::after']) { const c = view.getComputedStyle(el, side); if (c.content && !['none', 'normal', '""', "''"].includes(c.content)) skip('webPseudo'); }
    if (tag === 'img' || (tag === 'video' && el.getAttribute('poster'))) {
      if (!box.width || !box.height || s.visibility === 'hidden') return null;
      count++;
      return { ...item, name: el.getAttribute('alt')?.trim().slice(0, 60) || item.name, image: { src: (tag === 'img' ? (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src : el.getAttribute('poster')) ?? '' } };
    }
    if (tag === 'svg') {
      if (!box.width || !box.height || s.visibility === 'hidden') return null;
      count++;
      const copy = el.cloneNode(true) as SVGElement;
      // Colors from the page's stylesheet are written onto the shapes, because the drawing leaves the page.
      const [from, to] = [[el, ...el.querySelectorAll('*')], [copy, ...copy.querySelectorAll('*')]];
      from.forEach((n, i) => { const c = style(n); for (const k of ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'fill-rule', 'color']) { const v = c.getPropertyValue(k); if (v) (to[i] as SVGElement).style.setProperty(k, v); } });
      copy.setAttribute('width', `${box.width}`);
      copy.setAttribute('height', `${box.height}`);
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      return { ...item, svg: new XMLSerializer().serializeToString(copy) };
    }
    if (tag === 'video' || tag === 'canvas') { skip('webEmbed'); return null; }
    count++;
    if (/^(input|textarea|select)$/.test(tag)) {
      if ((el as HTMLInputElement).type === 'hidden' || !box.width) return null;
      if (/^(checkbox|radio)$/.test((el as HTMLInputElement).type) && !shows(s)) for (const k of ['top', 'right', 'bottom', 'left']) { css[`border-${k}-width`] = '1px'; css[`border-${k}-style`] = 'solid'; css[`border-${k}-color`] = 'rgb(118, 118, 118)'; for (const c of ['left', 'right']) if (k === 'top' || k === 'bottom') css[`border-${k}-${c}-radius`] = (el as HTMLInputElement).type === 'radio' ? '50%' : '2px'; }
      const words = fieldText(el as HTMLInputElement);
      if (words) item.kids.push(words);
      return item;
    }
    if (s.display === 'list-item' && !/none/.test(s.listStyleType) && s.listStylePosition === 'outside') {
      const size = parseFloat(s.fontSize);
      const numbered = /decimal/.test(s.listStyleType);
      const place = [...(el.parentElement?.children ?? [])].filter((k) => k.tagName === 'LI').indexOf(el) + (Number(el.parentElement?.getAttribute('start')) || 1);
      const tall = lineHeightOf(css);
      item.kids.push({ name: '', tag: 'text', x: box.left - size * (numbered ? 1.5 : 1.1), y: box.top + parseFloat(s.paddingTop), width: size, height: tall, css: { position: 'absolute' }, text: { content: numbered ? `${place}.` : '•', runs: [], css: { ...css, 'text-align': 'left' }, lines: 1 }, kids: [] });
    }
    let line: Node[] = [];
    const flush = () => {
      const now = line;
      line = [];
      if (!now.some((n) => (n.textContent ?? '').trim())) return;
      const things = apart(now);
      if (things) { for (const n of things) { const kid = visit(n, depth + 1); if (kid) item.kids.push(kid); } return; }
      const t = textOf(now, el);
      if (t && s.visibility !== 'hidden') item.kids.push(t);
    };
    for (const k of el.childNodes) {
      if (k.nodeType === Node.COMMENT_NODE) continue;
      if (inLine(k)) { if (!/flex|grid/.test(s.display) || k.nodeType === Node.TEXT_NODE) { line.push(k); continue; } flush(); line.push(k); flush(); continue; }
      flush();
      if (k.nodeType === Node.ELEMENT_NODE) { const kid = visit(k as Element, depth + 1); if (kid) item.kids.push(kid); }
    }
    flush();
    // Inline elements with a box of their own have one per line; a wrapper without size only matters for what is in it.
    if (!box.width && !box.height && !item.kids.length) return null;
    return item;
  };
  const root = visit(page.body, 0) ?? { name: 'Page', tag: 'body', x: 0, y: 0, width, height: 1, css: {}, kids: [] };
  const tall = Math.max(page.documentElement.scrollHeight, page.body.scrollHeight);
  const back = (el: Element) => { const s = style(el); return (readColor(s.backgroundColor, '#000')?.alpha ?? 0) > 0 || s.backgroundImage !== 'none' ? el : null; };
  const paper = back(page.documentElement) ?? back(page.body);
  const kids = paper === page.body ? root.kids : [root];
  return {
    name: 'Page', tag: 'page', x: 0, y: 0, width, height: Math.max(1, tall), kids,
    css: { ...read(paper ?? page.body, ['background-color', 'background-image', 'background-size']), ...(paper ? {} : { 'background-color': 'rgb(255, 255, 255)' }), 'overflow-x': 'hidden' },
  };
}

/** Shows a cleaned page where nobody sees it, waits for its pictures, and measures it. */
async function layOutPage(html: string, width: number, skipped: WebSkipList): Promise<WebItem> {
  const frame = document.createElement('iframe');
  // Only `allow-same-origin`, so it can be measured from here. Without `allow-scripts` nothing in it runs.
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.referrerPolicy = 'no-referrer';
  Object.assign(frame.style, { position: 'fixed', left: '-20000px', top: '0', width: `${width}px`, height: width < 600 ? '812px' : '900px', border: '0' });
  frame.srcdoc = html;
  const ready = new Promise<void>((resolve) => { frame.onload = () => resolve(); });
  document.body.append(frame);
  try {
    await Promise.race([ready, new Promise((r) => setTimeout(r, 12_000))]);
    const page = frame.contentDocument;
    if (!page?.body) throw new Error('web-unreadable');
    return measurePage(page, width, skipped);
  } finally { frame.remove(); }
}

const picturesIn = (item: WebItem, out = new Set<string>()): Set<string> => {
  if (item.image?.src) out.add(item.image.src);
  for (const [, , url] of (item.css['background-image'] ?? '').matchAll(/url\((["']?)(.*?)\1\)/g)) out.add(url);
  item.kids.forEach((k) => picturesIn(k, out));
  return out;
};

export interface WebImportOptions { width: number; pageId: string; at: Point; measure?: Edit['measure']; addImage: (file: File) => Promise<DesignImage | null> }
/** Pasted HTML as layers. The document given back holds everything it had, and the new frame. */
export async function importHtml(html: string, doc: () => DesignDocument, options: WebImportOptions): Promise<{ doc: DesignDocument; id: string; skipped: WebSkipList; layers: number }> {
  const clean = cleanPage(html);
  const root = await layOutPage(clean.html, options.width, clean.skipped);
  if (!root.kids.length) throw new Error('web-empty');
  root.name = clean.title || 'Page';
  const images = new Map<string, DesignImage>();
  let n = 0;
  await Promise.all([...picturesIn(root)].slice(0, 80).map(async (src) => {
    const blob = await (src.startsWith('data:') ? Promise.resolve(dataImageToBlob(src)) : loadLinkedImage(src)).catch(() => null);
    if (!blob?.type.startsWith('image/')) return;
    const image = await options.addImage(new File([blob], `web-${++n}.${blob.type.split('/')[1].replace('jpeg', 'jpg')}`, { type: blob.type })).catch(() => null);
    if (image) images.set(src, image);
  }));
  return addWeb(doc(), root, {
    color: (css) => readColor(css, '#000'), images, pageId: options.pageId, at: options.at, measure: options.measure,
    drawSvg: (edit, item, parentId, x, y) => { const art = readSvg(item.svg!); return art && placeSvg(edit, art, item.name, parentId, x, y); },
  }, clean.skipped);
}
