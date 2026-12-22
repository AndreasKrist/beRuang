import { applyTextCase } from './contrast.ts';
import { childrenOf, worldMatrix } from './document.ts';
import { localMatrix, multiply, type Matrix } from './geometry.ts';
import { piecesOf } from './richText.ts';
import type { DesignDocument, DesignNode, GradientPaint, Paint, Rect, TextRunLook } from './types.ts';
import { outlineOf, toPathText } from './vector.ts';
import { resolveTextPathInLocalSpace } from './textPath.ts';

/** What only the drawing engine knows about a text layer: where each line ended up. */
export interface TextLine { text: string; /** Where it begins in the layer's text. */ start: number; x: number; baseline: number }

export interface SvgHelp {
  lines: (n: DesignNode) => TextLine[];
  /** Picture data as a data: address, and where it lands in a layer of this size. */
  image: (imageId: string) => { href: string; width: number; height: number } | null;
  imageBox: (p: Extract<Paint, { type: 'image' }>, iw: number, ih: number, w: number, h: number) => Rect;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  // Control characters make the whole file unreadable.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const num = (n: number): string => String(Math.round(n * 1000) / 1000 || 0);
const matrix = (m: Matrix): string => {
  const isMove = m[0] === 1 && !m[1] && !m[2] && m[3] === 1;
  if (isMove) return m[4] || m[5] ? ` transform="translate(${num(m[4])} ${num(m[5])})"` : '';
  return ` transform="matrix(${m.map((v) => Math.round(v * 1e6) / 1e6 || 0).join(' ')})"`;
};
const visible = (paints: Paint[]): Paint[] => paints.filter((p) => p.visible && p.opacity > 0);

/** Writes one layer and everything in it as an SVG file. `bounds` is the part of the page to show. */
export function toSvg(doc: DesignDocument, id: string, bounds: Rect, help: SvgHelp): string {
  const { nodes } = doc;
  const defs: string[] = [];
  let count = 0;
  const define = (make: (name: string) => string): string => {
    const name = `d${++count}`;
    defs.push(make(name));
    return name;
  };

  const gradient = (p: GradientPaint, n: DesignNode): string => {
    const stops = [...p.stops].sort((a, b) => a.offset - b.offset).map((s) => {
      const alpha = s.color.length === 9 ? parseInt(s.color.slice(7), 16) / 255 : 1;
      return `<stop offset="${num(s.offset)}" stop-color="${s.color.slice(0, 7)}"${alpha < 1 ? ` stop-opacity="${num(alpha)}"` : ''}/>`;
    }).join('');
    const { width: w, height: h } = n;
    if (p.type === 'radial' || p.type === 'diamond') {
      return define((name) => `<radialGradient id="${name}" gradientUnits="userSpaceOnUse" cx="0.5" cy="0.5" r="0.5" gradientTransform="scale(${num(w)} ${num(h)})">${stops}</radialGradient>`);
    }
    const a = (p.angle * Math.PI) / 180;
    const half = (Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2;
    const dx = Math.sin(a) * half;
    const dy = -Math.cos(a) * half;
    return define((name) => `<linearGradient id="${name}" gradientUnits="userSpaceOnUse" x1="${num(w / 2 - dx)}" y1="${num(h / 2 - dy)}" x2="${num(w / 2 + dx)}" y2="${num(h / 2 + dy)}">${stops}</linearGradient>`);
  };
  const ink = (p: Paint, n: DesignNode, key: 'fill' | 'stroke'): string => {
    const value = p.type === 'solid' ? p.color : (p.type === 'image' || p.type === 'noise' || p.type === 'pattern') ? 'none' : `url(#${gradient(p, n)})`;
    return ` ${key}="${value}"${p.opacity < 1 ? ` ${key}-opacity="${num(p.opacity)}"` : ''}`;
  };

  /** The shape as an element without its ending, so paint attributes can follow. */
  const shape = (n: DesignNode): string => {
    if (n.type === 'ellipse' && !(n.arc && (n.arc.sweep < 360 || n.arc.innerRatio > 0))) return `<ellipse cx="${num(n.width / 2)}" cy="${num(n.height / 2)}" rx="${num(n.width / 2)}" ry="${num(n.height / 2)}"`;
    const [r] = n.radius;
    if ((n.type === 'rectangle' || n.type === 'frame') && n.radius.every((v) => v === r)) {
      const round = Math.min(r, n.width / 2, n.height / 2);
      return `<rect width="${num(n.width)}" height="${num(n.height)}"${round > 0 ? ` rx="${num(round)}"` : ''}`;
    }
    if (n.type === 'line') return `<line x2="${num(n.width)}" y2="0"`;
    const o = outlineOf(n)!;
    return `<path d="${toPathText(o.paths)}"${o.evenOdd ? ' fill-rule="evenodd" clip-rule="evenodd"' : ''}`;
  };
  const clip = (n: DesignNode): string => define((name) => `<clipPath id="${name}">${shape(n)}/></clipPath>`);

  const picture = (p: Extract<Paint, { type: 'image' }>, n: DesignNode): string => {
    const data = help.image(p.imageId);
    if (!data) return '';
    const b = help.imageBox(p, data.width, data.height, n.width, n.height);
    const turn = p.flipX || p.flipY ? ` transform="translate(${num(p.flipX ? b.x * 2 + b.width : 0)} ${num(p.flipY ? b.y * 2 + b.height : 0)}) scale(${p.flipX ? -1 : 1} ${p.flipY ? -1 : 1})"` : '';
    return `<g clip-path="url(#${clip(n)})"><image${turn} href="${data.href}" x="${num(b.x)}" y="${num(b.y)}" width="${num(b.width)}" height="${num(b.height)}" preserveAspectRatio="none"${p.opacity < 1 ? ` opacity="${num(p.opacity)}"` : ''}/></g>`;
  };

  const words = (n: DesignNode, paint: string, colored = false): string => {
    const s = n.textStyle!;
    const font = ` font-family="${esc(s.fontFamily)}, sans-serif" font-size="${num(s.fontSize)}" font-weight="${s.fontWeight}"`
      + (s.italic ? ' font-style="italic"' : '') + (s.letterSpacing ? ` letter-spacing="${num(s.letterSpacing)}"` : '')
      + (s.decoration !== 'none' ? ` text-decoration="${s.decoration}"` : '') + (s.openType?.smallCaps ? ' font-variant="small-caps"' : '');
    if (n.textPath?.targetId) {
      const pathOnCurve = resolveTextPathInLocalSpace(nodes, n);
      if (pathOnCurve) {
        const pathDef = define((name) => `<path id="${name}" d="${toPathText([pathOnCurve])}"/>`);
        const raw = applyTextCase((n.text ?? '').replace(/\r?\n/g, ' '), s.textCase);
        const anchor = n.textPath.align === 'center' ? 'middle' : n.textPath.align === 'end' ? 'end' : 'start';
        const basePct = Math.round((n.textPath.offset || 0) * 1000) / 10;
        const startOffset = n.textPath.align === 'center' ? `${num(Math.min(100, basePct + 50))}%`
          : n.textPath.align === 'end' ? `${num(Math.min(100, basePct + 100))}%` : `${num(basePct)}%`;
        return `<text xml:space="preserve"${font}${paint} text-anchor="${anchor}"><textPath href="#${pathDef}" startOffset="${startOffset}">${esc(raw)}</textPath></text>`;
      }
    }
    const pieces = piecesOf(n);
    const own = (look: TextRunLook): string => (look.fontFamily ? ` font-family="${esc(look.fontFamily)}, sans-serif"` : '') + (look.fontSize ? ` font-size="${num(look.fontSize)}"` : '')
      + (look.fontWeight ? ` font-weight="${look.fontWeight}"` : '') + (look.italic !== undefined ? ` font-style="${look.italic ? 'italic' : 'normal'}"` : '')
      + (look.letterSpacing !== undefined ? ` letter-spacing="${num(look.letterSpacing)}"` : '') + (look.decoration ? ` text-decoration="${look.decoration}"` : '')
      + (look.color && colored ? ` fill="${look.color}"` : '');
    const spans = help.lines(n).map((l) => pieces.map((p) => {
      const from = Math.max(p.start, l.start);
      const to = Math.min(p.end, l.start + l.text.length);
      if (from >= to) return '';
      // Only the first piece of a line is placed; the rest follow it.
      return `<tspan${from === l.start ? ` x="${num(l.x)}" y="${num(l.baseline)}"` : ''}${own(p.look)}>${esc(applyTextCase(l.text.slice(from - l.start, to - l.start), s.textCase))}</tspan>`;
    }).join('')).join('');
    return `<text xml:space="preserve"${font}${paint}>${spans}</text>`;
  };

  const strokes = (n: DesignNode): string => {
    const sides = (n.type === 'rectangle' || n.type === 'frame') ? n.strokeSides : undefined;
    const hasPerSide = Boolean(sides && sides.some((w) => w > 0));
    if (!hasPerSide && n.strokeWidth <= 0) return '';
    if (hasPerSide && sides) {
      const [t, r, b, l] = sides.map((v) => Math.max(0, v));
      const outScale = n.strokeAlign === 'inside' ? 0 : n.strokeAlign === 'center' ? 0.5 : 1;
      const inScale = 1 - outScale;
      const ox = -l * outScale;
      const oy = -t * outScale;
      const ow = n.width + (l + r) * outScale;
      const oh = n.height + (t + b) * outScale;
      const ix = l * inScale;
      const iy = t * inScale;
      const iw = Math.max(0, n.width - (l + r) * inScale);
      const ih = Math.max(0, n.height - (t + b) * inScale);
      const d = `M${num(ox)} ${num(oy)}h${num(ow)}v${num(oh)}h${num(-ow)}Z M${num(ix)} ${num(iy)}h${num(iw)}v${num(ih)}h${num(-iw)}Z`;
      return visible(n.strokes).filter((p) => p.type !== 'image' && p.type !== 'noise' && p.type !== 'pattern').map((p) => `<path d="${d}" fill-rule="evenodd"${ink(p, n, 'fill')}/>`).join('');
    }
    const open = n.type === 'line' || !!n.vector?.paths.some((p) => !p.closed);
    const center = n.strokeAlign === 'center' || open || n.type === 'text';
    return visible(n.strokes).filter((p) => p.type !== 'image' && p.type !== 'noise' && p.type !== 'pattern').map((p) => {
      const dash = n.strokeDash > 0 ? ` stroke-dasharray="${num(n.strokeDash)}"` : '';
      const join = n.strokeJoin ?? (n.type === 'vector' || n.type === 'text' ? 'round' : 'miter');
      const cap = n.strokeCap ?? (n.type === 'vector' ? 'round' : 'butt');
      const caps = (join !== 'miter' ? ` stroke-linejoin="${join}"` : '') + (cap !== 'butt' ? ` stroke-linecap="${cap}"` : '');
      const line = `${ink(p, n, 'stroke')} stroke-width="${num(center ? n.strokeWidth : n.strokeWidth * 2)}"${dash}${caps} fill="none"`;
      if (n.type === 'text') return words(n, line);
      let out = `${shape(n)}${line}/>`;
      if (n.type === 'line') {
        const size = n.strokeWidth * 4;
        const head = (tip: number, dir: number) => `<path d="M${num(tip - dir * size)} ${num(-size * 0.8)}L${num(tip)} 0L${num(tip - dir * size)} ${num(size * 0.8)}"${ink(p, n, 'stroke')} stroke-width="${num(n.strokeWidth)}" fill="none"/>`;
        if (n.arrowStart) out += head(0, -1);
        if (n.arrowEnd) out += head(n.width, 1);
      }
      if (center) return out;
      // SVG strokes always sit on the line: draw them twice as wide and cut away the wrong half.
      if (n.strokeAlign === 'inside') return `<g clip-path="url(#${clip(n)})">${out}</g>`;
      const reach = n.strokeWidth * 2;
      const box = `x="${num(-reach)}" y="${num(-reach)}" width="${num(n.width + reach * 2)}" height="${num(n.height + reach * 2)}"`;
      const mask = define((name) => `<mask id="${name}" maskUnits="userSpaceOnUse" ${box}><rect ${box} fill="#fff"/>${shape(n)} fill="#000"/></mask>`);
      return `<g mask="url(#${mask})">${out}</g>`;
    }).join('');
  };

  const filter = (n: DesignNode): string => {
    const steps: string[] = [];
    for (const e of n.effects) {
      if (!e.visible) continue;
      if (e.type === 'drop-shadow') steps.push(`<feDropShadow dx="${num(e.x)}" dy="${num(e.y)}" stdDeviation="${num(e.blur / 2)}" flood-color="${e.color}" flood-opacity="${num(e.opacity)}"/>`);
      else if (e.type === 'layer-blur') steps.push(`<feGaussianBlur stdDeviation="${num(e.blur / 2)}"/>`);
      else if (e.type === 'inner-shadow') {
        steps.push(
          `<feComponentTransfer in="SourceAlpha" result="out"><feFuncA type="linear" slope="-1" intercept="1"/></feComponentTransfer>`
          + `<feGaussianBlur in="out" stdDeviation="${num(e.blur / 2)}"/><feOffset dx="${num(e.x)}" dy="${num(e.y)}" result="soft"/>`
          + `<feFlood flood-color="${e.color}" flood-opacity="${num(e.opacity)}"/><feComposite in2="soft" operator="in"/><feComposite in2="SourceAlpha" operator="in" result="inner"/>`
          + '<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="inner"/></feMerge>',
        );
      }
    }
    if (!steps.length) return '';
    return define((name) => `<filter id="${name}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">${steps.join('')}</filter>`);
  };

  const list = (all: DesignNode[]): string => {
    let out = '';
    let held: { mask: string; body: string } | null = null;
    const close = () => { if (held) out += `<g mask="url(#${held.mask})">${held.body}</g>`; held = null; };
    for (const n of all) {
      if (n.mask && n.visible) {
        close();
        const body = layer(n);
        held = { body: '', mask: define((name) => `<mask id="${name}" style="mask-type:alpha">${body}</mask>`) };
      } else if (held) (held as { body: string }).body += layer(n);
      else out += layer(n);
    }
    close();
    return out;
  };

  const layer = (n: DesignNode, at: Matrix = localMatrix(n)): string => {
    if (!n.visible || n.opacity <= 0) return '';
    const kids = childrenOf(nodes, n.id);
    let body = '';
    if (n.type === 'text') body = visible(n.fills).filter((p) => p.type !== 'image').map((p, _i, all) => words(n, ink(p, n, 'fill'), all.length === 1 && p.type === 'solid')).join('');
    else if (n.type !== 'group' && n.type !== 'line') body = visible(n.fills).map((p) => (p.type === 'image' ? picture(p, n) : `${shape(n)}${ink(p, n, 'fill')}/>`)).join('');
    if (kids.length) {
      const inside = list(kids);
      body += n.clip && n.type === 'frame' && inside ? `<g clip-path="url(#${clip(n)})">${inside}</g>` : inside;
    }
    body += strokes(n);
    if (!body) return '';
    const f = filter(n);
    const look = (n.opacity < 1 ? ` opacity="${num(n.opacity)}"` : '') + (n.blendMode !== 'normal' ? ` style="mix-blend-mode:${n.blendMode}"` : '') + (f ? ` filter="url(#${f})"` : '');
    return `<g${matrix(at)}${look}>${body}</g>`;
  };

  const n = nodes[id];
  const body = layer({ ...n, visible: true }, multiply([1, 0, 0, 1, -bounds.x, -bounds.y], worldMatrix(nodes, id)));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(bounds.width)}" height="${num(bounds.height)}" viewBox="0 0 ${num(bounds.width)} ${num(bounds.height)}">`
    + (defs.length ? `<defs>${defs.join('')}</defs>` : '') + `${body}</svg>`;
}
