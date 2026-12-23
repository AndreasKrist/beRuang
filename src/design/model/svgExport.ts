import { isShade, needsBaking, shadeOf } from './effects.ts';
import { applyTextCase } from './contrast.ts';
import { creditLines } from './credits.ts';
import { childrenOf, worldMatrix } from './document.ts';
import { localMatrix, multiply, type Matrix } from './geometry.ts';
import { piecesOf } from './richText.ts';
import type { DesignDocument, DesignNode, GradientPaint, OpenTypeFeatures, Paint, Rect, TextRunLook, VectorPath } from './types.ts';
import { areasOf, type FillGroup } from './network.ts';
import { linesOf, outlineOf, toPathText } from './vector.ts';
import { isOnPath, resolveTextPathInLocalSpace } from './textPath.ts';
import { bendsAsPath, jobKey, needsPicture } from './fallback.ts';
import { isPlainList, runsOf } from './runs.ts';
import { fontFeatureSettingsCss, fontVariationSettingsCss } from './typography.ts';
import { warpPaths } from './warp.ts';
import { hasWidths, widthOutline } from './widths.ts';

/** What only the drawing engine knows about a text layer: where each line ended up. */
export interface TextLine { text: string; /** Where it begins in the layer's text. */ start: number; x: number; baseline: number; /** A bullet or number, which isn't in the layer's text. */ mark?: boolean }

export interface SvgHelp {
  lines: (n: DesignNode) => TextLine[];
  /** Picture data as a data: address, and where it lands in a layer of this size. */
  image: (imageId: string) => { href: string; width: number; height: number } | null;
  imageBox: (p: Extract<Paint, { type: 'image' }>, iw: number, ih: number, w: number, h: number) => Rect;
  /** A layer SVG has no words for, drawn by the engine, and where it goes. See `fallback.ts`. */
  /** Real letter shapes, for a file that has to look the same without the font. */
  letters?: (nodeId: string) => { color?: string; paths: VectorPath[] }[] | null;
  picture?: (key: string) => ({ href: string } & Rect) | null;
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
  const credits = creditLines(doc, [id]);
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
  const path = (n: DesignNode, o: { paths: VectorPath[]; evenOdd: boolean }): string => `<path d="${toPathText(bendsAsPath(n) ? warpPaths(n, o.paths) : o.paths)}"${o.evenOdd ? ' fill-rule="evenodd" clip-rule="evenodd"' : ''}`;
  const shape = (n: DesignNode): string => {
    if (bendsAsPath(n)) {
      const flat = outlineOf(n)!;
      return `<path d="${toPathText(warpPaths(n, flat.paths))}"${flat.evenOdd ? ' fill-rule="evenodd" clip-rule="evenodd"' : ''}`;
    }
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
  const clip = (n: DesignNode, area?: FillGroup | null): string => define((name) => `<clipPath id="${name}">${area ? path(n, area) : shape(n)}/></clipPath>`);

  const picture = (p: Extract<Paint, { type: 'image' }>, n: DesignNode, area?: FillGroup | null): string => {
    const data = help.image(p.imageId);
    if (!data) return '';
    const b = help.imageBox(p, data.width, data.height, n.width, n.height);
    const turn = p.flipX || p.flipY ? ` transform="translate(${num(p.flipX ? b.x * 2 + b.width : 0)} ${num(p.flipY ? b.y * 2 + b.height : 0)}) scale(${p.flipX ? -1 : 1} ${p.flipY ? -1 : 1})"` : '';
    return `<g clip-path="url(#${clip(n, area)})"><image${turn} href="${data.href}" x="${num(b.x)}" y="${num(b.y)}" width="${num(b.width)}" height="${num(b.height)}" preserveAspectRatio="none"${p.opacity < 1 ? ` opacity="${num(p.opacity)}"` : ''}/></g>`;
  };

  const typeCss = (ot: OpenTypeFeatures | undefined, axes?: Record<string, number>): string => {
    const css = [fontFeatureSettingsCss(ot), fontVariationSettingsCss(axes)].map((v, i) => v && `${['font-feature-settings', 'font-variation-settings'][i]}:${v.replace(/"/g, "'")}`).filter(Boolean);
    return css.length ? ` style="${css.join(';')}"` : '';
  };
  const words = (n: DesignNode, paint: string, colored = false): string => {
    const s = n.textStyle!;
    const shapes = help.letters?.(n.id);
    if (shapes) return shapes.map((l) => `<path d="${toPathText(l.paths)}"${l.color && colored ? paint.replace(/ fill="[^"]*"/, ` fill="${l.color}"`) : paint}/>`).join('');
    const font = ` font-family="${esc(s.fontFamily)}, sans-serif" font-size="${num(s.fontSize)}" font-weight="${s.fontWeight}"`
      + (s.italic ? ' font-style="italic"' : '') + (s.letterSpacing ? ` letter-spacing="${num(s.letterSpacing)}"` : '')
      + (s.decoration !== 'none' ? ` text-decoration="${s.decoration}"` : '') + (s.openType?.smallCaps ? ' font-variant="small-caps"' : '') + typeCss(s.openType, s.fontAxes);
    if (isOnPath(n) && n.textPath) {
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
      + (look.color && colored ? ` fill="${look.color}"` : '') + (look.openType ? typeCss(look.openType) : '');
    const spans = help.lines(n).map((l) => (l.mark ? `<tspan x="${num(l.x)}" y="${num(l.baseline)}"${own(pieces.find((p) => l.start >= p.start && l.start < p.end)?.look ?? {})}>${esc(l.text)}</tspan>` : pieces.map((p) => {
      const from = Math.max(p.start, l.start);
      const to = Math.min(p.end, l.start + l.text.length);
      if (from >= to) return '';
      // Only the first piece of a line is placed; the rest follow it.
      return `<tspan${from === l.start ? ` x="${num(l.x)}" y="${num(l.baseline)}"` : ''}${own(p.look)}>${esc(applyTextCase(l.text.slice(from - l.start, to - l.start), s.vertical ? 'none' : s.textCase))}</tspan>`;
    }).join(''))).join('');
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
    if (hasWidths(n)) {
      const d = toPathText(widthOutline(n));
      return visible(n.strokes).filter((p) => p.type !== 'image' && p.type !== 'noise' && p.type !== 'pattern').map((p) => `<path d="${d}"${ink(p, n, 'fill')}/>`).join('');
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
      // Where lines branch, a stroke runs along every line, not only around the outside.
      let out = `${n.vector?.network ? path(n, linesOf(n)!) : shape(n)}${line}/>`;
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
    // A layer with grain or growing blur is a picture that has its effects in it.
    if (needsBaking(n)) return '';
    for (const e of n.effects) {
      if (!e.visible) continue;
      if (e.type === 'layer-blur') { steps.push(`<feGaussianBlur stdDeviation="${num(e.blur / 2)}"/>`); continue; }
      if (!isShade(e)) continue;
      const s = shadeOf(e);
      const grow = (from: string) => (s.spread ? `<feMorphology in="${from}" operator="dilate" radius="${num(s.spread)}"/>` : '');
      if (!s.inner) {
        steps.push(s.spread
          ? `${grow('SourceAlpha')}<feGaussianBlur stdDeviation="${num(s.blur / 2)}" result="soft"/><feFlood flood-color="${s.color}" flood-opacity="${num(s.opacity)}"/><feComposite in2="soft" operator="in" result="glow"/><feMerge><feMergeNode in="glow"/><feMergeNode in="SourceGraphic"/></feMerge>`
          : `<feDropShadow dx="${num(s.x)}" dy="${num(s.y)}" stdDeviation="${num(s.blur / 2)}" flood-color="${s.color}" flood-opacity="${num(s.opacity)}"/>`);
      } else {
        steps.push(
          `<feComponentTransfer in="SourceAlpha" result="out"><feFuncA type="linear" slope="-1" intercept="1"/></feComponentTransfer>${grow('out')}`
          + `<feGaussianBlur${s.spread ? '' : ' in="out"'} stdDeviation="${num(s.blur / 2)}"/><feOffset dx="${num(s.x)}" dy="${num(s.y)}" result="soft"/>`
          + `<feFlood flood-color="${s.color}" flood-opacity="${num(s.opacity)}"/><feComposite in2="soft" operator="in"/><feComposite in2="SourceAlpha" operator="in" result="inner"/>`
          + '<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="inner"/></feMerge>',
        );
      }
    }
    if (!steps.length) return '';
    return define((name) => `<filter id="${name}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">${steps.join('')}</filter>`);
  };

  /** What a mask shows: its shape, or how light it is, or everything but that. */
  const maskOf = (masks: DesignNode[]): string => {
    const [first] = masks;
    const body = masks.map((m) => layer(m)).join('');
    const light = first.maskMode === 'luminance';
    if (!first.maskInvert) return define((name) => `<mask id="${name}" style="mask-type:${light ? 'luminance' : 'alpha'}">${body}</mask>`);
    const parent = nodes[first.parentId];
    const wide = { x: -1000, y: -1000, width: (parent?.width ?? 4000) + 2000, height: (parent?.height ?? 4000) + 2000 };
    const area = `x="${num(wide.x)}" y="${num(wide.y)}" width="${num(wide.width)}" height="${num(wide.height)}"`;
    const filter = define((name) => (light
      ? `<filter id="${name}" filterUnits="userSpaceOnUse" ${area} color-interpolation-filters="sRGB"><feColorMatrix values="-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0"/></filter>`
      : `<filter id="${name}" filterUnits="userSpaceOnUse" ${area}><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"/></filter>`));
    return define((name) => `<mask id="${name}" maskUnits="userSpaceOnUse" ${area}>`
      + (light ? `<g filter="url(#${filter})"><rect ${area} fill="#000"/>${body}</g>` : `<rect ${area} fill="#fff"/><g filter="url(#${filter})">${body}</g>`) + '</mask>');
  };

  const list = (all: DesignNode[]): string => {
    if (isPlainList(all)) return all.map((n) => layer(n)).join('');
    return runsOf(all).map((run) => {
      if (run.kind === 'plain') return layer(run.node);
      if (run.kind === 'mask') {
        const inside = list(run.content);
        return inside ? `<g mask="url(#${maskOf(run.masks)})">${inside}</g>` : '';
      }
      const { base, clipped } = run;
      if (!base.visible || base.opacity <= 0) return '';
      const bare: DesignNode = { ...base, opacity: 1, blendMode: 'normal' };
      const under = layer(bare);
      const on = clipped.map((n) => layer(n)).join('');
      const mask = define((name) => `<mask id="${name}" style="mask-type:alpha">${layer({ ...bare, effects: [] })}</mask>`);
      const look = lookOf(base);
      // A masked group mixes with nothing outside it, so the base has to be in there to be mixed with.
      const mixes = clipped.some((n) => n.visible && n.blendMode !== 'normal');
      return `<g${look || ' style="isolation:isolate"'}>${under}${on ? `<g mask="url(#${mask})">${mixes ? layer({ ...bare, effects: [] }) : ''}${on}</g>` : ''}</g>`;
    }).join('');
  };
  const lookOf = (n: DesignNode): string => (n.opacity < 1 ? ` opacity="${num(n.opacity)}"` : '') + (n.blendMode !== 'normal' ? ` style="mix-blend-mode:${n.blendMode}"` : '');
  const mixed = (p: Paint, art: string): string => (p.blendMode && p.blendMode !== 'normal' && art ? `<g style="mix-blend-mode:${p.blendMode}">${art}</g>` : art);

  const layer = (n: DesignNode, at: Matrix = localMatrix(n)): string => {
    if (!n.visible || n.opacity <= 0) return '';
    const kids = childrenOf(nodes, n.id);
    const kind = help.picture ? needsPicture(doc, n, 'svg') : null;
    const drawn = kind && help.picture!(jobKey(kind, n.id));
    let body = '';
    if (drawn) body = `<image href="${drawn.href}" x="${num(drawn.x)}" y="${num(drawn.y)}" width="${num(drawn.width)}" height="${num(drawn.height)}" preserveAspectRatio="none"/>`;
    else {
      const fills = visible(n.fills);
      if (n.type === 'text') body = fills.filter((p) => p.type !== 'image').map((p, _i, all) => mixed(p, words(n, ink(p, n, 'fill'), all.length === 1 && p.type === 'solid'))).join('');
      else if (n.type !== 'group' && n.type !== 'line') body = (areasOf(n) ?? [null]).map((area) => visible(area?.fills ?? n.fills).map((p) => mixed(p, p.type === 'image' ? picture(p, n, area) : `${area ? path(n, area) : shape(n)}${ink(p, n, 'fill')}/>`)).join('')).join('');
      if (body && fills.some((p) => p.blendMode && p.blendMode !== 'normal')) body = `<g style="isolation:isolate">${body}</g>`;
    }
    if (kids.length && !(drawn && kind === 'all')) {
      const inside = list(kids);
      body += n.clip && n.type === 'frame' && inside ? `<g clip-path="url(#${clip(n)})">${inside}</g>` : inside;
    }
    if (!drawn || (kind === 'self' && kids.length)) body += strokes(n);
    if (!body) return '';
    const f = filter(n);
    const look = lookOf(n) + (f ? ` filter="url(#${f})"` : '');
    return `<g${matrix(at)}${look}>${body}</g>`;
  };

  const n = nodes[id];
  const body = layer({ ...n, visible: true }, multiply([1, 0, 0, 1, -bounds.x, -bounds.y], worldMatrix(nodes, id)));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(bounds.width)}" height="${num(bounds.height)}" viewBox="0 0 ${num(bounds.width)} ${num(bounds.height)}">${credits.length ? `<desc>${esc(`Photo credits: ${credits.join('; ')}`)}</desc>` : ''}`
    + (defs.length ? `<defs>${defs.join('')}</defs>` : '') + `${body}</svg>`;
}
