import { createNode, Edit, newId } from './document.ts';
import { arrangeFrame } from './layout.ts';
import { orderBetween } from './order.ts';
import type { AutoLayout, BlendMode, DesignDocument, DesignImage, DesignNode, Effect, GradientStop, Paint, Point, TextRun, TextRunLook, TextStyle } from './types.ts';

/*
 * Turns a page that a browser has laid out into layers. `webImport.ts` measures it; this file only sees plain data.
 * Auto layout is used where it gives the very same places as the browser did, and nowhere else.
 */

export interface WebText { content: string; runs: { start: number; end: number; css: Css }[]; css: Css; lines: number }
export interface WebItem {
  name: string; tag: string; /** On the page, without any turn. */ x: number; y: number; width: number; height: number; rotation?: number;
  css: Css; text?: WebText; image?: { src: string }; svg?: string; kids: WebItem[];
}
/** Computed values, by their CSS names. */
export type Css = Record<string, string>;
export type WebSkipped = 'webImage' | 'webEmbed' | 'webPseudo' | 'webStyle' | 'webScript' | 'webTransform' | 'webMany' | 'webBackground';
export type WebSkipList = Partial<Record<WebSkipped, number>>;
export type ReadColor = (css: string) => { color: string; alpha: number } | null;
export interface WebOptions {
  color: ReadColor; images: Map<string, DesignImage>; pageId: string; at: Point; measure?: Edit['measure'];
  /** Puts a drawing into the document. Null when it can't be read. */
  drawSvg?: (edit: Edit, item: WebItem, parentId: string, x: number, y: number) => string | null;
}

const px = (v: string | undefined, or = 0): number => { const n = parseFloat(v ?? ''); return Number.isFinite(n) ? n : or; };
const round = (v: number): number => Math.round(v * 100) / 100 || 0;
/** Splits at commas that aren't inside brackets. */
export function splitList(css: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '(') depth++; else if (css[i] === ')') depth--;
    else if (css[i] === ',' && !depth) { out.push(css.slice(from, i)); from = i + 1; }
  }
  return [...out, css.slice(from)].map((s) => s.trim()).filter(Boolean);
}
const solidOf = (c: { color: string; alpha: number }): Paint => ({ id: newId(), type: 'solid', color: c.color, opacity: Math.round(c.alpha * 1000) / 1000, visible: true });

const SIDES: Record<string, number> = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270 };
/** A CSS gradient as a fill. Stops without a place are spread out evenly, as CSS does. */
export function readGradient(css: string, color: ReadColor, width: number, height: number): Paint | null {
  const m = /^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/is.exec(css.trim());
  if (!m || m[1]) return null;
  const parts = splitList(m[3]);
  let angle = 180;
  const first = parts[0].toLowerCase();
  const corner = /^to (top|bottom) (left|right)$|^to (left|right) (top|bottom)$/.exec(first);
  if (/^-?[\d.]+deg$/.test(first)) { angle = parseFloat(first); parts.shift(); } else if (/^-?[\d.]+turn$/.test(first)) { angle = parseFloat(first) * 360; parts.shift(); } else if (first in SIDES) { angle = SIDES[first]; parts.shift(); } else if (corner) {
    // Toward a corner means that the line through the other two has one color.
    const up = first.includes('top');
    const right = first.includes('right');
    angle = (Math.atan2(right ? height : -height, up ? width : -width) * 180) / Math.PI;
    parts.shift();
  } else if (m[2] !== 'linear' && !color(parts[0].replace(/\s+-?[\d.]+(%|px|deg)?.*$/, ''))) {
    const from = /from\s+(-?[\d.]+)deg/.exec(first);
    angle = from ? parseFloat(from[1]) : 0;
    parts.shift();
  }
  const length = m[2] === 'linear' ? Math.abs(width * Math.sin((angle * Math.PI) / 180)) + Math.abs(height * Math.cos((angle * Math.PI) / 180)) : Math.hypot(width, height) / 2;
  const stops: { color: string; offset: number | null }[] = [];
  for (const p of parts) {
    const at = [...p.matchAll(/\s(-?[\d.]+)(%|px|deg)/g)].filter((x) => x.index > p.lastIndexOf(')'));
    const c = color(at.length ? p.slice(0, at[0].index) : p);
    if (!c) return null;
    const hex = c.alpha < 1 ? `${c.color}${Math.round(c.alpha * 255).toString(16).padStart(2, '0').toUpperCase()}` : c.color;
    const place = at.map((x) => (x[2] === '%' ? parseFloat(x[1]) / 100 : x[2] === 'deg' ? parseFloat(x[1]) / 360 : parseFloat(x[1]) / (length || 1)));
    if (!place.length) stops.push({ color: hex, offset: null }); else for (const o of place) stops.push({ color: hex, offset: o });
  }
  if (stops.length < 2) return null;
  stops[0].offset ??= 0;
  stops[stops.length - 1].offset ??= 1;
  for (let i = 1; i < stops.length; i++) {
    if (stops[i].offset !== null) continue;
    let end = i;
    while (stops[end].offset === null) end++;
    for (let k = i; k < end; k++) stops[k].offset = stops[i - 1].offset! + ((stops[end].offset! - stops[i - 1].offset!) * (k - i + 1)) / (end - i + 1);
  }
  const clean: GradientStop[] = stops.map((s) => ({ color: s.color, offset: Math.max(0, Math.min(1, Math.round(s.offset! * 10000) / 10000)) }));
  return { id: newId(), visible: true, opacity: 1, type: m[2] === 'linear' ? 'linear' : m[2] === 'radial' ? 'radial' : 'angular', angle: Math.round((((angle % 360) + 360) % 360) * 10) / 10, stops: clean };
}

export function readShadows(css: string | undefined, color: ReadColor): Effect[] {
  if (!css || css === 'none') return [];
  return splitList(css).flatMap((s): Effect[] => {
    const inset = /\binset\b/.test(s);
    const sizes = [...s.replace(/\([^)]*\)/g, '').matchAll(/(-?[\d.]+)px/g)].map((m) => parseFloat(m[1]));
    const c = color(s.replace(/\binset\b/, '').replace(/(?:^|\s)-?[\d.]+px/g, ' ').trim());
    if (!c || sizes.length < 2 || !c.alpha) return [];
    return [{ id: newId(), type: inset ? 'inner-shadow' : 'drop-shadow', visible: true, color: c.color, opacity: Math.round(c.alpha * 1000) / 1000, x: sizes[0], y: sizes[1], blur: sizes[2] ?? 0 }];
  // CSS paints the first shadow on top.
  }).reverse();
}

const BLENDS = new Set<string>(['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'plus-lighter']);
const GENERIC: Record<string, string> = { 'sans-serif': 'Inter', 'system-ui': 'Inter', '-apple-system': 'Inter', blinkmacsystemfont: 'Inter', 'ui-sans-serif': 'Inter', arial: 'Inter', helvetica: 'Inter', 'helvetica neue': 'Inter', 'segoe ui': 'Inter', serif: 'Lora', 'ui-serif': 'Lora', 'times new roman': 'Lora', times: 'Lora', georgia: 'Lora', monospace: 'JetBrains Mono', 'ui-monospace': 'JetBrains Mono', 'courier new': 'JetBrains Mono', consolas: 'JetBrains Mono', menlo: 'JetBrains Mono', cursive: 'Caveat' };
/** The first family that isn't only a name for "whatever this computer has". */
export function readFamily(css: string | undefined): string {
  const [first = 'Inter'] = splitList(css ?? '').map((f) => f.replace(/^["']|["']$/g, ''));
  return GENERIC[first.toLowerCase()] ?? first;
}

const lettersOf = (css: Css, color: ReadColor): { style: Partial<TextStyle>; ink: { color: string; alpha: number } } => {
  const size = px(css['font-size'], 16) || 16;
  const line = css['text-decoration-line'] ?? css['text-decoration'] ?? '';
  return {
    ink: color(css.color ?? '#000') ?? { color: '#000000', alpha: 1 },
    style: {
      fontFamily: readFamily(css['font-family']), fontSize: round(size), fontWeight: Math.round(px(css['font-weight'], 400)), italic: /italic|oblique/.test(css['font-style'] ?? ''), letterSpacing: round(px(css['letter-spacing'])),
      decoration: line.includes('underline') ? 'underline' : line.includes('line-through') ? 'line-through' : 'none',
    },
  };
};
/** The height of a line in px. `normal` is what most fonts come out at. */
export const lineHeightOf = (css: Css): number => px(css['line-height'], (px(css['font-size'], 16) || 16) * 1.2);

interface Look { fills: Paint[]; props: Partial<DesignNode>; painted: boolean }

export function addWeb(base: DesignDocument, root: WebItem, options: WebOptions, before: WebSkipList = {}): { doc: DesignDocument; id: string; skipped: WebSkipList; layers: number } {
  const { color, images } = options;
  // Letters are as wide here as they were in the browser, or no layout would ever fit. Our own fonts come at the end.
  const edit = new Edit(base);
  const skipped: WebSkipList = { ...before };
  const skip = (why: WebSkipped) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  let count = 0;

  const useImage = (src: string, fit: string | undefined): Paint | null => {
    const image = images.get(src);
    // One without an address was already counted when it was taken out.
    if (!image) { if (src) skip('webImage'); return null; }
    if (!edit.images[image.id]) edit.images = { ...edit.images, [image.id]: image };
    return { id: newId(), type: 'image', imageId: image.id, fit: fit === 'contain' || fit === 'scale-down' || fit === 'none' ? 'fit' : fit === 'fill' ? 'stretch' : 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true };
  };
  const lookOf = (item: WebItem): Look => {
    const { css } = item;
    const fills: Paint[] = [];
    const back = color(css['background-color'] ?? 'transparent');
    if (back?.alpha) fills.push(solidOf(back));
    // CSS paints the first one on top, here the last one is.
    const layers = css['background-image'] && css['background-image'] !== 'none' ? splitList(css['background-image']) : [];
    const sizes = splitList(css['background-size'] ?? '');
    layers.map((l, i) => {
      const url = /^url\(["']?(.*?)["']?\)$/s.exec(l);
      if (url) return useImage(url[1], sizes[i % (sizes.length || 1)] === 'contain' ? 'contain' : 'cover');
      const g = readGradient(l, color, item.width, item.height);
      if (!g) skip('webBackground');
      return g;
    }).reverse().forEach((p) => { if (p) fills.push(p); });
    const sides = (['top', 'right', 'bottom', 'left'] as const).map((s) => ({ width: /^(none|hidden)$/.test(css[`border-${s}-style`] ?? 'none') ? 0 : px(css[`border-${s}-width`]), color: color(css[`border-${s}-color`] ?? ''), style: css[`border-${s}-style`] }));
    const drawn = sides.filter((s) => s.width > 0 && s.color?.alpha);
    const even = drawn.length === 4 && drawn.every((s) => s.width === drawn[0].width);
    const corner = (name: string): number => { const v = (css[`border-${name}-radius`] ?? '0').split(' ')[0]; return round(Math.min(v.endsWith('%') ? (px(v) / 100) * Math.min(item.width, item.height) : px(v), Math.min(item.width, item.height) / 2)); };
    const effects = readShadows(css['box-shadow'], color);
    const blur = /blur\(([\d.]+)px\)/.exec(css.filter ?? '');
    const behind = /blur\(([\d.]+)px\)/.exec(css['backdrop-filter'] ?? '');
    if (blur) effects.push({ id: newId(), type: 'layer-blur', visible: true, blur: parseFloat(blur[1]) * 2 });
    if (behind) effects.push({ id: newId(), type: 'background-blur', visible: true, blur: parseFloat(behind[1]) * 2 });
    const clip = /hidden|clip|auto|scroll/.test(`${css['overflow-x'] ?? ''} ${css['overflow-y'] ?? ''}`);
    return {
      fills, painted: fills.length > 0 || drawn.length > 0 || effects.length > 0 || clip,
      props: {
        opacity: Math.max(0, Math.min(1, px(css.opacity, 1))), blendMode: (BLENDS.has(css['mix-blend-mode'] ?? '') ? css['mix-blend-mode'] : 'normal') as BlendMode, effects, clip,
        radius: ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(corner) as DesignNode['radius'],
        ...(drawn.length ? { strokes: [solidOf(drawn[0].color!)], strokeWidth: drawn[0].width, strokeAlign: 'inside' as const, ...(even ? {} : { strokeSides: sides.map((s) => (s.color?.alpha ? s.width : 0)) as DesignNode['strokeSides'] }), strokeDash: drawn[0].style === 'dashed' ? drawn[0].width * 3 : drawn[0].style === 'dotted' ? drawn[0].width : 0 } : {}),
      },
    };
  };
  const place = (item: WebItem, parentId: string, from: Point) => ({ parentId, order: orderBetween(edit.children(parentId).at(-1)?.order ?? null, null), name: item.name.slice(0, 120) || item.tag, x: round(item.x - from.x), y: round(item.y - from.y), width: round(Math.max(1, item.width)), height: round(Math.max(1, item.height)), ...(item.rotation ? { rotation: round(item.rotation) } : {}) });

  const putText = (item: WebItem, parentId: string, from: Point): string => {
    const t = item.text!;
    const { style, ink } = lettersOf(t.css, color);
    const runs = t.runs.flatMap((r): TextRun[] => {
      const own = lettersOf(r.css, color);
      const look: TextRunLook = Object.fromEntries(Object.entries(own.style).filter(([k, v]) => v !== style[k as keyof TextStyle]));
      if (own.ink.color !== ink.color) look.color = own.ink.color;
      return Object.keys(look).length ? [{ start: r.start, end: r.end, look }] : [];
    });
    const align = t.css['text-align'];
    count++;
    return edit.insert(createNode('text', {
      ...place(item, parentId, from), name: t.content.trim().split('\n')[0].slice(0, 60) || 'Text', text: t.content, fills: [solidOf(ink)], effects: readShadows(t.css['text-shadow'], color), ...(runs.length ? { runs } : {}),
      textResize: t.lines > 1 ? 'auto-height' : 'auto-width',
      textStyle: { ...style, lineHeight: Math.round((lineHeightOf(t.css) / (style.fontSize || 16)) * 1000) / 1000, align: align === 'center' ? 'center' : align === 'right' || align === 'end' ? 'right' : 'left', ...(['uppercase', 'lowercase', 'capitalize'].includes(t.css['text-transform'] ?? '') ? { textCase: ({ uppercase: 'upper', lowercase: 'lower', capitalize: 'title' } as const)[t.css['text-transform'] as 'uppercase'] } : {}) },
    })).id;
  };

  const put = (item: WebItem, parentId: string, from: Point): string | null => {
    if (item.text) return putText(item, parentId, from);
    if (item.svg) { const id = options.drawSvg?.(edit, item, parentId, round(item.x - from.x), round(item.y - from.y)) ?? null; if (id) count++; else skip('webEmbed'); return id; }
    const look = lookOf(item);
    if (item.image) {
      const fill = useImage(item.image.src, item.css['object-fit'] ?? 'fill');
      count++;
      const { clip: _clip, ...props } = look.props;
      return edit.insert(createNode('rectangle', { ...place(item, parentId, from), ...props, fills: [...look.fills, fill ?? { id: newId(), type: 'solid', color: '#D5CEBE', opacity: 1, visible: true }] })).id;
    }
    // A box that shows nothing and holds one thing is only there for the code.
    if (!look.painted && item.kids.length === 1 && look.props.opacity === 1 && !item.rotation && item !== root) return put(item.kids[0], parentId, from);
    if (!item.kids.length) {
      if (!look.painted || !look.fills.length && !look.props.strokes) return null;
      count++;
      const { clip: _clip, ...props } = look.props;
      return edit.insert(createNode('rectangle', { ...place(item, parentId, from), ...props, fills: look.fills })).id;
    }
    count++;
    const id = edit.insert(createNode('frame', { ...place(item, parentId, from), ...look.props, fills: look.fills })).id;
    const kids: { id: string; item: WebItem }[] = [];
    // What is lifted up with z-index comes later in the list, so on top.
    const lift = (k: WebItem) => (k.css.position && k.css.position !== 'static' || /flex|grid/.test(item.css.display ?? '') ? Math.round(px(k.css['z-index'])) : 0);
    for (const k of item.kids.map((kid, i) => ({ kid, i })).sort((a, b) => lift(a.kid) - lift(b.kid) || a.i - b.i)) { const made = put(k.kid, id, { x: item.x, y: item.y }); if (made) kids.push({ id: made, item: k.kid }); }
    if (!kids.length && !look.fills.length && !look.props.strokes) { edit.remove(id); count--; return null; }
    layOut(id, item, kids);
    return id;
  };

  /** Tries auto layout. It stays only when everything ends up where the browser had it. */
  const layOut = (id: string, item: WebItem, kids: { id: string; item: WebItem }[]): void => {
    const { css } = item;
    const out = (k: WebItem) => /absolute|fixed/.test(k.css.position ?? '');
    const flow = kids.filter((k) => !out(k.item));
    if (!flow.length || kids.some((k) => k.item.rotation)) return;
    const display = css.display ?? 'block';
    const flex = display.includes('flex');
    const grid = display.includes('grid');
    const n = edit.nodes[id];
    const was = new Map(kids.map((k) => [k.id, edit.nodes[k.id]]));
    const box = (k: { id: string }) => was.get(k.id)!;
    // Links and buttons that stand in one line of text, without flex.
    const across = [...flow].sort((a, b) => box(a).x - box(b).x);
    const inARow = !flex && !grid && flow.length > 1 && across.every((k, i) => !i || box(k).x >= box(across[i - 1]).x + box(across[i - 1]).width - 0.5)
      && Math.max(...flow.map((k) => box(k).y)) < Math.min(...flow.map((k) => box(k).y + box(k).height));
    const direction: AutoLayout['direction'] = inARow || (flex && !(css['flex-direction'] ?? 'row').startsWith('column')) ? 'row' : 'column';
    // In the order they are seen, so a reversed row reads the right way.
    const seen = [...flow].sort((a, b) => (direction === 'row' && !grid && css['flex-wrap'] !== 'wrap' ? box(a).x - box(b).x : box(a).y - box(b).y || box(a).x - box(b).x));
    const pad = (['top', 'right', 'bottom', 'left'] as const).map((s) => round(px(css[`padding-${s}`]) + (/^(none|hidden)$/.test(css[`border-${s}-style`] ?? 'none') ? 0 : px(css[`border-${s}-width`])))) as AutoLayout['padding'];
    const [near, size] = direction === 'row' ? (['x', 'width'] as const) : (['y', 'height'] as const);
    const between = seen.slice(1).map((k, i) => box(k)[near] - box(seen[i])[near] - box(seen[i])[size]);
    const average = (list: number[]): number => (list.length ? Math.max(0, list.reduce((a, b) => a + b, 0) / list.length) : 0);
    // Whole pixels, as someone would type them. What that moves things by is let through below.
    const gap = Math.round(average(between));
    const off = (v: number): number => Math.abs(v - Math.round(v));
    const slack = 1.5 + Math.max(off(average(between)), off(px(css['column-gap'])), off(px(css['row-gap']))) * (seen.length - 1);
    const first = box(seen[0]);
    const measured: AutoLayout['padding'] = direction === 'row' ? [pad[0], pad[1], pad[2], round(Math.max(0, first.x))] : [round(Math.max(0, first.y)), pad[1], pad[2], pad[3]];
    const justify = ({ center: 'center', 'flex-end': 'end', end: 'end', 'space-between': 'between' } as const)[css['justify-content'] as 'center'] ?? 'start';
    const align = ({ center: 'center', 'flex-end': 'end', end: 'end' } as const)[css['align-items'] as 'center'] ?? 'start';
    const tries: AutoLayout[] = [];
    const columns = grid ? (css['grid-template-columns'] ?? '').split(' ').filter((c) => /px$/.test(c)).map(parseFloat) : [];
    if (columns.length > 1 && columns.every((c) => Math.abs(c - columns[0]) < 1)) tries.push({ mode: 'grid', columns: columns.length, direction: 'row', gap: Math.round(px(css['column-gap'])), rowGap: Math.round(px(css['row-gap'])), padding: pad, justify: 'start', align: 'start', wrap: false });
    else if (flex) {
      const wrap = css['flex-wrap'] === 'wrap';
      const own = Math.round(px(css[direction === 'row' ? 'column-gap' : 'row-gap']));
      tries.push({ direction, gap: own, padding: pad, justify, align, wrap, ...(wrap ? { rowGap: Math.round(px(css[direction === 'row' ? 'row-gap' : 'column-gap'])) } : {}) });
      if (!wrap) tries.push({ direction, gap, padding: pad, justify, align, wrap: false }, { direction, gap, padding: measured, justify: 'start', align, wrap: false });
    } else if (inARow) {
      const top = round(Math.max(0, Math.min(...flow.map((k) => box(k).y))));
      const last = box(seen[seen.length - 1]);
      const right = /^(right|end)$/.test(css['text-align'] ?? '');
      const around: AutoLayout['padding'] = [top, right ? round(Math.max(0, n.width - last.x - last.width)) : pad[1], pad[2], right ? pad[3] : measured[3]];
      for (const how of ['start', 'center', 'end'] as const) tries.push({ direction, gap, padding: around, justify: right ? 'end' : 'start', align: how, wrap: false });
    } else if (flow.length > 1 || (item.kids.length === 1 && pad.some((p) => p > 0))) tries.push({ direction: 'column', gap, padding: measured, justify: 'start', align: css['text-align'] === 'center' ? 'center' : 'start', wrap: false });
    if (!tries.length) return;

    const orders = seen.map((k) => box(k).order).sort();
    const content = { x: n.width - pad[1] - pad[3], y: n.height - pad[0] - pad[2] };
    // In a row or column, only stretched things take all the room across it.
    const stretches = !flex ? !inARow : /^(normal|stretch|)$/.test(css['align-items'] ?? '');
    const attempt = (layout: AutoLayout, fill: boolean): boolean => {
      seen.forEach((k, i) => {
        const b = box(k);
        const text = b.type === 'text';
        const grows = px(k.item.css['flex-grow']) > 0 && flex;
        const wide = !text && Math.abs(b.width - content.x) < 1;
        const tall = !text && Math.abs(b.height - content.y) < 1;
        const fillX = fill && !text && (direction === 'row' ? grows : wide && stretches);
        const fillY = fill && !text && (direction === 'row' ? tall && stretches : grows);
        edit.patch(k.id, { ...b, order: orders[i], ...(fillX && !grid ? { sizeX: 'fill' as const } : {}), ...(fillY && !grid ? { sizeY: 'fill' as const } : {}) });
      });
      kids.filter((k) => out(k.item)).forEach((k) => edit.patch(k.id, { ...box(k), absolute: true }));
      edit.patch(id, { ...n, layout });
      arrangeFrame(edit, id);
      return seen.every((k) => { const [a, b] = [edit.nodes[k.id], box(k)]; return Math.abs(a.x - b.x) < slack && Math.abs(a.y - b.y) < slack && Math.abs(a.width - b.width) < 1.5 && Math.abs(a.height - b.height) < 1.5; });
    };
    const done = tries.some((t) => attempt(t, true) || attempt(t, false));
    if (!done) { for (const k of kids) edit.patch(k.id, { ...box(k), absolute: undefined, sizeX: undefined, sizeY: undefined }); edit.patch(id, { ...n, layout: undefined }); return; }
    // As high as what is in it, when that is how high it came out. As wide only where the browser did the same.
    const fits = (change: Partial<DesignNode>): void => {
      const kept = new Map([id, ...edit.descendants(id).map((d) => d.id)].map((k) => [k, edit.nodes[k]]));
      if (seen.some((k) => (change.sizeY && edit.nodes[k.id].sizeY === 'fill') || (change.sizeX && edit.nodes[k.id].sizeX === 'fill'))) return;
      edit.patch(id, change);
      arrangeFrame(edit, id);
      const now = edit.nodes[id];
      if (Math.abs(now.width - n.width) > slack || Math.abs(now.height - n.height) > slack) for (const [k, old] of kept) edit.patch(k, { ...old, sizeX: old.sizeX, sizeY: old.sizeY });
    };
    fits({ sizeY: 'hug' });
    if (display.startsWith('inline') || item.tag === 'button') fits({ sizeX: 'hug' });
  };

  const from = { x: root.x - options.at.x, y: root.y - options.at.y };
  const id = put(root, options.pageId, from) ?? edit.insert(createNode('frame', { ...place(root, options.pageId, from) })).id;
  const doc = edit.finish();
  if (!options.measure) return { doc, id, skipped, layers: count };
  const last = new Edit(doc, options.measure);
  for (const n of [last.nodes[id], ...last.descendants(id)]) if (n?.type === 'text') last.touch(n.id);
  return { doc: last.finish(), id, skipped, layers: count };
}
