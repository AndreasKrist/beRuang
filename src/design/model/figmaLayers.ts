import { cropTo } from './crop.ts';
import { setNetwork } from './commands.ts';
import { createNode, Edit, newId, worldMatrix } from './document.ts';
import { applyTo, invert, multiply, type Matrix } from './geometry.ts';
import { facesOf, fromPaths, weld } from './network.ts';
import { orderBetween } from './order.ts';
import type { AutoLayout, BlendMode, DesignDocument, DesignImage, DesignNode, Effect, GradientStop, Paint, Point, Sizing, StrokeCap, StrokeJoin, TextRun, TextRunLook, TextStyle, VectorPath } from './types.ts';
import { fromPathText, segmentsOf, pointOn, shapeFrom } from './vector.ts';

/*
 * Turns what Figma's REST API says about a file into layers of our own. Plain data in, plain data out: fetching is
 * done in `figmaImport.ts`. What has no counterpart here is counted, so the import can say what was left out.
 */

// ---------------------------------------------------------------- what Figma sends

interface FColor { r: number; g: number; b: number; a?: number }
export interface FPaint {
  type: string; visible?: boolean; opacity?: number; blendMode?: string; color?: FColor;
  gradientHandlePositions?: Point[]; gradientStops?: { position: number; color: FColor }[];
  imageRef?: string; scaleMode?: string; scalingFactor?: number; imageTransform?: number[][];
}
interface FEffect { type: string; visible?: boolean; radius?: number; spread?: number; color?: FColor; offset?: Point }
interface FStyle {
  fontFamily?: string; fontWeight?: number; fontSize?: number; italic?: boolean; letterSpacing?: number; lineHeightPx?: number; lineHeightUnit?: string;
  textAlignHorizontal?: string; textAlignVertical?: string; textCase?: string; textDecoration?: string; textAutoResize?: string; textTruncation?: string; maxLines?: number;
  paragraphSpacing?: number; fills?: FPaint[]; opentypeFlags?: Record<string, number>;
}
export interface FNode {
  id: string; name?: string; type: string; visible?: boolean; locked?: boolean; children?: FNode[];
  size?: Point; relativeTransform?: number[][]; absoluteBoundingBox?: { x: number; y: number; width: number; height: number } | null;
  fills?: FPaint[]; strokes?: FPaint[]; strokeWeight?: number; individualStrokeWeights?: { top: number; right: number; bottom: number; left: number };
  strokeAlign?: string; strokeDashes?: number[]; strokeCap?: string; strokeJoin?: string; backgroundColor?: FColor;
  cornerRadius?: number; rectangleCornerRadii?: number[]; effects?: FEffect[]; opacity?: number; blendMode?: string;
  clipsContent?: boolean; isMask?: boolean; maskType?: string; constraints?: { horizontal: string; vertical: string };
  layoutMode?: string; itemSpacing?: number; counterAxisSpacing?: number; paddingLeft?: number; paddingRight?: number; paddingTop?: number; paddingBottom?: number;
  primaryAxisAlignItems?: string; counterAxisAlignItems?: string; layoutWrap?: string; layoutPositioning?: string; layoutSizingHorizontal?: string; layoutSizingVertical?: string;
  minWidth?: number; maxWidth?: number; minHeight?: number; maxHeight?: number; gridColumnCount?: number; gridColumnGap?: number; gridRowGap?: number;
  fillGeometry?: { path: string; windingRule?: string; overrideID?: number }[]; strokeGeometry?: { path: string; windingRule?: string }[]; fillOverrideTable?: Record<string, { fills?: FPaint[] } | null>;
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number }; booleanOperation?: string;
  characters?: string; style?: FStyle; characterStyleOverrides?: number[]; styleOverrideTable?: Record<string, FStyle>; lineTypes?: string[];
  componentId?: string; preserveRatio?: boolean; targetAspectRatio?: Point;
}

/** Why something was left out or came in as something simpler. The words are in `words.ts`. */
export type Skipped = 'figVideo' | 'figPattern' | 'figEffect' | 'figWidget' | 'figFlipped' | 'figImage' | 'figCenter' | 'figInstance' | 'figSlice' | 'figHidden' | 'figMany' | 'figBlend';
export type SkipList = Partial<Record<Skipped, number>>;

const MOST_LAYERS = 8000;
const num = (v: unknown, or = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : or);
const round = (v: number, k = 100): number => Math.round(v * k) / k || 0;
const hex = (c?: FColor): string => `#${[c?.r, c?.g, c?.b].map((v) => Math.round(Math.max(0, Math.min(1, num(v))) * 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const isShown = (p: { visible?: boolean }): boolean => p.visible !== false;

const BLENDS: Record<string, BlendMode> = {
  MULTIPLY: 'multiply', SCREEN: 'screen', OVERLAY: 'overlay', DARKEN: 'darken', LIGHTEN: 'lighten', COLOR_DODGE: 'color-dodge', COLOR_BURN: 'color-burn', HARD_LIGHT: 'hard-light',
  SOFT_LIGHT: 'soft-light', DIFFERENCE: 'difference', EXCLUSION: 'exclusion', HUE: 'hue', SATURATION: 'saturation', COLOR: 'color', LUMINOSITY: 'luminosity', LINEAR_DODGE: 'plus-lighter', LINEAR_BURN: 'color-burn',
};

/** Figma lets a gradient run between any two points; ours runs like CSS, from edge to edge along an angle. */
export function gradientLine(handles: Point[], stops: GradientStop[], width: number, height: number): { angle: number; stops: GradientStop[] } {
  const [p, q] = handles.map((h) => ({ x: h.x * width, y: h.y * height }));
  const d = { x: q.x - p.x, y: q.y - p.y };
  const size = Math.hypot(d.x, d.y);
  if (size < 1e-6) return { angle: 180, stops };
  const angle = (Math.round((Math.atan2(d.x, -d.y) * 180) / Math.PI * 10) / 10 + 360) % 360;
  const u = { x: d.x / size, y: d.y / size };
  const half = (Math.abs(width * u.x) + Math.abs(height * u.y)) / 2;
  const on = (a: Point) => ((a.x - width / 2) * u.x + (a.y - height / 2) * u.y + half) / (2 * half);
  const [from, to] = [on(p), on(q)];
  const placed = stops.map((s) => ({ ...s, offset: from + (to - from) * s.offset })).sort((a, b) => a.offset - b.offset);
  return { angle, stops: within(placed) };
}
const channels = (c: string): number[] => [1, 3, 5, 7].map((i) => (c.length > i ? parseInt(c.slice(i, i + 2), 16) : 255));
const mixColor = (a: string, b: string, t: number): string => {
  const [p, q] = [channels(a), channels(b)];
  const out = p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase();
  return `#${out.endsWith('FF') ? out.slice(0, 6) : out}`;
};
/** Cuts off what lies before 0 and after 1, with the color it has right there. */
function within(stops: GradientStop[]): GradientStop[] {
  const at = (x: number): string => {
    const i = stops.findIndex((s) => s.offset >= x);
    if (i === 0) return stops[0].color;
    if (i < 0) return stops[stops.length - 1].color;
    const [a, b] = [stops[i - 1], stops[i]];
    return mixColor(a.color, b.color, (x - a.offset) / (b.offset - a.offset || 1));
  };
  const inner = stops.filter((s) => s.offset >= 0 && s.offset <= 1).map((s) => ({ ...s, offset: round(s.offset, 10000) }));
  return [...(stops[0].offset < 0 ? [{ offset: 0, color: at(0) }] : []), ...inner, ...(stops[stops.length - 1].offset > 1 ? [{ offset: 1, color: at(1) }] : [])];
}

/** Images a tree uses, so they can be fetched before the layers are made. */
export function imageRefs(roots: FNode[]): string[] {
  const out = new Set<string>();
  const walk = (n: FNode) => {
    const tables = [...Object.values(n.styleOverrideTable ?? {}), ...Object.values(n.fillOverrideTable ?? {})].flatMap((s) => s?.fills ?? []);
    for (const p of [...(n.fills ?? []), ...(n.strokes ?? []), ...tables]) if (p.type === 'IMAGE' && p.imageRef && isShown(p)) out.add(p.imageRef);
    if (n.visible !== false || n.children?.length) n.children?.forEach(walk);
  };
  roots.forEach(walk);
  return [...out];
}

// ---------------------------------------------------------------- layers

const matrixOf = (t?: number[][]): Matrix | null => (t?.length === 2 && t.every((r) => r.length === 3 && r.every(Number.isFinite)) ? [t[0][0], t[1][0], t[0][1], t[1][1], t[0][2], t[1][2]] : null);
const boxAround = (m: Matrix, w: number, h: number) => {
  const c = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }].map((p) => applyTo(m, p));
  return { x: Math.min(...c.map((p) => p.x)), y: Math.min(...c.map((p) => p.y)) };
};
const FRAMES = ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION'];
const SHAPES = ['RECTANGLE', 'ELLIPSE', 'LINE', 'VECTOR', 'STAR', 'REGULAR_POLYGON', 'POLYGON'];
const GRADIENTS: Record<string, 'linear' | 'radial' | 'angular' | 'diamond'> = { GRADIENT_LINEAR: 'linear', GRADIENT_RADIAL: 'radial', GRADIENT_ANGULAR: 'angular', GRADIENT_DIAMOND: 'diamond' };
const SIZING: Record<string, Sizing> = { HUG: 'hug', FILL: 'fill' };

export interface FigmaTree { /** One per page or chosen layer. */ roots: { page: string; nodes: FNode[] }[] }
export interface FigmaResult { doc: DesignDocument; ids: string[]; skipped: SkipList; layers: number }

/**
 * Adds the layers to a document: pages by name when `pages` is on, or everything on one page at `at`.
 * An instance stays linked to its component when the copy that follows it looks like it did in Figma.
 */
export function addFigma(base: DesignDocument, tree: FigmaTree, options: { images: Map<string, DesignImage>; pageId: string; at: Point; pages: boolean; measure?: Edit['measure'] }): FigmaResult {
  const loose = new Set<string>();
  for (let round = 0; ; round++) {
    const { result, wrong } = build(base, tree, options, loose);
    const more = wrong.filter((id) => !loose.has(id));
    if (!more.length || round > 5) return result;
    more.forEach((id) => loose.add(id));
  }
}

function build(base: DesignDocument, tree: FigmaTree, { images, pageId, at, pages, measure }: Parameters<typeof addFigma>[2], loose: Set<string>): { result: FigmaResult; wrong: string[] } {
  const edit = new Edit(base, measure);
  const skipped: SkipList = {};
  const skip = (why: Skipped) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const made = new Map<string, string>();
  const instances: { id: string; figma: FNode }[] = [];
  const where = new Map<string, Point>();
  let count = 0;
  /** How far everything moves from where it was in Figma. */
  let origin: Point = { x: 0, y: 0 };

  const paintOf = (p: FPaint, w: number, h: number): Paint | null => {
    const look = { id: newId(), visible: isShown(p), opacity: round(num(p.opacity, 1) * (p.type === 'SOLID' ? num(p.color?.a, 1) : 1), 1000), ...(p.blendMode && BLENDS[p.blendMode] ? { blendMode: BLENDS[p.blendMode] } : {}) };
    if (p.type === 'SOLID') return { ...look, type: 'solid', color: hex(p.color) };
    if (p.type.startsWith('GRADIENT_') && p.gradientStops?.length) {
      const stops = p.gradientStops.map((s) => { const a = num(s.color.a, 1); return { offset: s.position, color: a < 1 ? `${hex(s.color)}${Math.round(a * 255).toString(16).padStart(2, '0').toUpperCase()}` : hex(s.color) }; });
      const type = GRADIENTS[p.type] ?? 'linear';
      const handles = p.gradientHandlePositions;
      if (type === 'linear' && handles && handles.length > 1) return { ...look, type, ...gradientLine(handles, stops, w, h) };
      // The others start in the middle here. Off-center ones look a little different.
      if (handles?.[0] && Math.hypot(handles[0].x - 0.5, handles[0].y - 0.5) > 0.05) skip('figCenter');
      const angle = handles && handles.length > 1 ? gradientLine(handles, stops, w, h).angle : 0;
      return { ...look, type, angle: type === 'radial' ? 0 : angle, stops: stops.sort((a, b) => a.offset - b.offset) };
    }
    if (p.type === 'IMAGE') {
      const image = p.imageRef ? images.get(p.imageRef) : undefined;
      if (!image) { skip('figImage'); return { ...look, type: 'solid', color: '#D5CEBE' }; }
      if (!edit.images[image.id]) edit.images = { ...edit.images, [image.id]: image };
      if (p.scaleMode === 'TILE') return { ...look, type: 'pattern', imageId: image.id, scale: Math.max(0.1, Math.min(5, num(p.scalingFactor, 1))), spacing: 0, offsetX: 0, offsetY: 0 };
      return { ...look, type: 'image', imageId: image.id, fit: p.scaleMode === 'FIT' ? 'fit' : p.scaleMode === 'STRETCH' && !p.imageTransform ? 'stretch' : 'fill', zoom: 1, panX: 0, panY: 0, ...cropOf(p.imageTransform, image, w, h) };
    }
    skip(p.type === 'VIDEO' ? 'figVideo' : 'figPattern');
    return null;
  };
  /** A crop in Figma is a window on the picture; here it is a zoom and a shift. */
  const cropOf = (t: number[][] | undefined, image: DesignImage, w: number, h: number) => {
    const [sx, sy] = [num(t?.[0]?.[0]), num(t?.[1]?.[1])];
    if (!t || sx <= 0 || sy <= 0 || Math.abs(num(t[0]?.[1])) > 0.01 || !w || !h) return {};
    return cropTo({ x: (-num(t[0][2]) / sx) * w, y: (-num(t[1][2]) / sy) * h, width: w / sx, height: h / sy }, image.width, image.height, w, h);
  };
  const paints = (list: FPaint[] | undefined, w: number, h: number, noImage = false): Paint[] => (list ?? []).flatMap((p) => {
    if (noImage && (p.type === 'IMAGE' || p.type === 'VIDEO' || p.type === 'PATTERN')) { skip('figPattern'); return []; }
    return paintOf(p, w, h) ?? [];
  });
  const effects = (list: FEffect[] | undefined): Effect[] => (list ?? []).flatMap((e): Effect[] => {
    const look = { id: newId(), visible: isShown(e) };
    if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') return [{ ...look, type: e.type === 'DROP_SHADOW' ? 'drop-shadow' : 'inner-shadow', color: hex(e.color), opacity: round(num(e.color?.a, 1), 1000), x: round(num(e.offset?.x)), y: round(num(e.offset?.y)), blur: round(num(e.radius)) }];
    if (e.type === 'LAYER_BLUR' || e.type === 'BACKGROUND_BLUR') return [{ ...look, type: e.type === 'LAYER_BLUR' ? 'layer-blur' : 'background-blur', blur: round(num(e.radius)) }];
    skip('figEffect');
    return [];
  });

  const letters = (s: FStyle): Partial<TextStyle> => ({
    ...(s.fontFamily ? { fontFamily: s.fontFamily } : {}), ...(s.fontWeight ? { fontWeight: Math.round(s.fontWeight) } : {}), ...(s.fontSize ? { fontSize: round(s.fontSize) } : {}),
    ...(s.italic !== undefined ? { italic: s.italic } : {}), ...(s.letterSpacing !== undefined ? { letterSpacing: round(s.letterSpacing) } : {}),
    ...(s.textDecoration ? { decoration: s.textDecoration === 'UNDERLINE' ? 'underline' as const : s.textDecoration === 'STRIKETHROUGH' ? 'line-through' as const : 'none' as const } : {}),
  });
  const textProps = (n: FNode, w: number, h: number): Omit<Partial<DesignNode>, 'textStyle'> & { textStyle: Partial<TextStyle> } => {
    const s = n.style ?? {};
    const text = n.characters ?? '';
    const size = num(s.fontSize, 12) || 12;
    const base = letters(s);
    const runs: TextRun[] = [];
    const over = n.characterStyleOverrides ?? [];
    for (let i = 0; i < over.length && i < text.length;) {
      let end = i + 1;
      while (end < text.length && (over[end] ?? 0) === over[i]) end++;
      const own = over[i] ? n.styleOverrideTable?.[over[i]] : undefined;
      if (own) {
        const look: TextRunLook = Object.fromEntries(Object.entries(letters(own)).filter(([k, v]) => v !== base[k as keyof typeof base]));
        const ink = own.fills?.find((p) => p.type === 'SOLID' && isShown(p));
        if (ink) look.color = hex(ink.color);
        if (Object.keys(look).length) runs.push({ start: i, end, look });
      }
      i = end;
    }
    const lists = [...new Set((n.lineTypes ?? []).filter((t) => t !== 'NONE'))];
    return {
      text, ...(runs.length ? { runs } : {}), fills: paints(n.fills, w, h), strokes: paints(n.strokes, w, h, true),
      textResize: s.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'auto-width' : s.textAutoResize === 'HEIGHT' ? 'auto-height' : 'fixed',
      textStyle: {
        ...base, lineHeight: round(s.lineHeightPx ? s.lineHeightPx / size : 1.2, 1000),
        align: ({ CENTER: 'center', RIGHT: 'right' } as const)[s.textAlignHorizontal as 'CENTER'] ?? 'left', verticalAlign: ({ CENTER: 'middle', BOTTOM: 'bottom' } as const)[s.textAlignVertical as 'CENTER'] ?? 'top',
        ...(s.textCase && ['UPPER', 'LOWER', 'TITLE'].includes(s.textCase) ? { textCase: s.textCase.toLowerCase() as 'upper' } : {}),
        ...(s.paragraphSpacing ? { paragraphSpacing: s.paragraphSpacing } : {}), ...(s.textTruncation === 'ENDING' && s.maxLines ? { maxLines: s.maxLines } : {}),
        ...(lists.length === 1 && n.lineTypes!.every((t) => t === lists[0]) ? { list: lists[0] === 'ORDERED' ? 'number' as const : 'bullet' as const } : {}),
        ...(s.opentypeFlags && Object.keys(s.opentypeFlags).length ? { openType: { tags: Object.fromEntries(Object.entries(s.opentypeFlags).filter(([k]) => /^[A-Za-z0-9]{4}$/.test(k)).map(([k, v]) => [k.toLowerCase(), v])) } } : {}),
      },
    };
  };

  const layoutOf = (n: FNode): AutoLayout | undefined => {
    if (!n.layoutMode || n.layoutMode === 'NONE') return undefined;
    const grid = n.layoutMode === 'GRID';
    return {
      ...(grid ? { mode: 'grid' as const, columns: Math.max(1, Math.min(24, num(n.gridColumnCount, 2))) } : {}), direction: n.layoutMode === 'VERTICAL' ? 'column' : 'row',
      gap: round(grid ? num(n.gridColumnGap) : Math.max(0, num(n.itemSpacing))), ...(grid ? { rowGap: num(n.gridRowGap) } : n.layoutWrap === 'WRAP' ? { rowGap: round(num(n.counterAxisSpacing, num(n.itemSpacing))) } : {}),
      padding: [num(n.paddingTop), num(n.paddingRight), num(n.paddingBottom), num(n.paddingLeft)],
      justify: ({ CENTER: 'center', MAX: 'end', SPACE_BETWEEN: 'between' } as const)[n.primaryAxisAlignItems as 'CENTER'] ?? 'start', align: ({ CENTER: 'center', MAX: 'end' } as const)[n.counterAxisAlignItems as 'CENTER'] ?? 'start', wrap: n.layoutWrap === 'WRAP',
    };
  };

  const strokeProps = (n: FNode, w: number, h: number): Partial<DesignNode> => {
    const sides = n.individualStrokeWeights;
    return {
      strokes: paints(n.strokes, w, h, true), strokeWidth: round(num(n.strokeWeight, 1)), strokeAlign: n.strokeAlign === 'OUTSIDE' ? 'outside' : n.strokeAlign === 'CENTER' ? 'center' : 'inside', strokeDash: round(num(n.strokeDashes?.[0])),
      ...(sides ? { strokeSides: [sides.top, sides.right, sides.bottom, sides.left] as DesignNode['strokeSides'] } : {}),
      ...(n.strokeCap && ['ROUND', 'SQUARE'].includes(n.strokeCap) ? { strokeCap: n.strokeCap.toLowerCase() as StrokeCap } : { strokeCap: 'butt' as const }), strokeJoin: (['ROUND', 'BEVEL'].includes(n.strokeJoin ?? '') ? n.strokeJoin!.toLowerCase() : 'miter') as StrokeJoin,
    };
  };

  /** The shape of a drawn layer. Without a filled inside, the outline of its stroke is all there is to go by. */
  const drawn = (n: FNode, w: number, h: number): { props: Partial<DesignNode>; net?: ReturnType<typeof fromPaths>; paths: VectorPath[]; evenOdd: boolean } | null => {
    const read = (list?: { path: string; windingRule?: string }[]) => (list ?? []).flatMap((g) => fromPathText(g.path));
    const fill = read(n.fillGeometry);
    const evenOdd = (n.fillGeometry?.[0]?.windingRule ?? '') === 'EVENODD';
    if (fill.length) {
      const own = n.fillGeometry!.filter((g) => g.overrideID !== undefined && n.fillOverrideTable?.[g.overrideID]?.fills);
      const props = { ...strokeProps(n, w, h), fills: paints(n.fills, w, h) };
      if (!own.length) return { props, paths: fill, evenOdd };
      const net = weld(fromPaths(fill));
      const flat = own.map((g) => ({ lines: fromPathText(g.path).map((p) => segmentsOf(p).flatMap((s) => Array.from({ length: 12 }, (_, k) => pointOn(s, k / 12)))), fills: paints(n.fillOverrideTable![g.overrideID!]!.fills, w, h) }));
      const inside = (lines: Point[][], p: Point) => lines.reduce((odd, line) => line.reduce((o, a, i) => { const b = line[(i + 1) % line.length]; return a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x ? !o : o; }, odd), false);
      const regions = facesOf(net).flatMap((f) => { const g = flat.find((o) => inside(o.lines, f.spot)); return g ? [{ around: f.key.split(',').map(Number), fills: g.fills }] : []; });
      return { props, paths: fill, evenOdd, net: { ...net, regions } };
    }
    const line = read(n.strokeGeometry);
    if (!line.length) return null;
    return { props: { fills: paints(n.strokes, w, h, true), strokes: [] }, paths: line, evenOdd: false };
  };

  /** `frame` is where Figma counts from: the nearest frame, because groups don't count. `ours` is the parent here. */
  const put = (n: FNode, parentId: string, frame: Matrix, group: Matrix, inInstance: boolean): string | null => {
    if (count >= MOST_LAYERS) { skip('figMany'); return null; }
    const isFrame = FRAMES.includes(n.type);
    if (n.type === 'SLICE') { skip('figSlice'); return null; }
    if (!isFrame && !SHAPES.includes(n.type) && !['GROUP', 'TEXT', 'BOOLEAN_OPERATION'].includes(n.type)) { skip('figWidget'); return null; }
    if (n.type === 'GROUP' && !n.children?.length) return null;
    const box = n.absoluteBoundingBox;
    const w = Math.max(0, num(n.size?.x, num(box?.width)));
    const h = Math.max(0, num(n.size?.y, num(box?.height)));
    const own = matrixOf(n.relativeTransform);
    let world: Matrix = own ? multiply(frame, own) : [1, 0, 0, 1, num(box?.x), num(box?.y)];
    if (own && box && frame !== group) {
      // Whether a layer in a group counts from the group or from the frame around it: the box it says it has decides.
      const other = multiply(group, own);
      const off = (m: Matrix) => { const b = boxAround(m, w, h); return Math.abs(b.x - box.x - origin.x) + Math.abs(b.y - box.y - origin.y); };
      if (off(other) < off(world)) world = other;
    }
    const m = multiply(invert(worldNow(parentId)), world);
    const flipped = m[0] * m[3] - m[1] * m[2] < 0;
    const rotation = round((Math.atan2(m[1], m[0]) * 180) / Math.PI);
    const middle = applyTo(m, { x: w / 2, y: h / 2 });
    count++;
    if (n.blendMode && !['PASS_THROUGH', 'NORMAL'].includes(n.blendMode) && !BLENDS[n.blendMode]) skip('figBlend');
    if (flipped && (isFrame || n.type === 'TEXT' || n.type === 'GROUP')) skip('figFlipped');
    const inFlow = !!edit.nodes[parentId]?.layout;
    const constraints = {
      h: ({ RIGHT: 'right', CENTER: 'center', LEFT_RIGHT: 'left-right', SCALE: 'scale' } as const)[n.constraints?.horizontal as 'RIGHT'] ?? 'left',
      v: ({ BOTTOM: 'bottom', CENTER: 'center', TOP_BOTTOM: 'top-bottom', SCALE: 'scale' } as const)[n.constraints?.vertical as 'BOTTOM'] ?? 'top',
    } as DesignNode['constraints'];
    const props = {
      parentId, order: orderBetween(edit.children(parentId).at(-1)?.order ?? null, null), name: (n.name ?? '').slice(0, 120) || 'Layer', x: round(middle.x - w / 2), y: round(middle.y - h / 2), width: round(w), height: round(h), rotation,
      visible: n.visible !== false, locked: !!n.locked, opacity: round(num(n.opacity, 1), 1000), blendMode: BLENDS[n.blendMode ?? ''] ?? 'normal' as BlendMode, effects: effects(n.effects), constraints,
      ...(n.preserveRatio || n.targetAspectRatio ? { lockRatio: true } : {}), ...(n.isMask ? { mask: true, ...(n.maskType === 'LUMINANCE' ? { maskMode: 'luminance' as const } : {}) } : {}),
      ...(inFlow ? { ...(n.layoutPositioning === 'ABSOLUTE' ? { absolute: true } : {}), ...(SIZING[n.layoutSizingHorizontal ?? ''] === 'fill' ? { sizeX: 'fill' as const } : {}), ...(SIZING[n.layoutSizingVertical ?? ''] === 'fill' ? { sizeY: 'fill' as const } : {}) } : {}),
      ...(n.minWidth ? { minWidth: n.minWidth } : {}), ...(n.maxWidth ? { maxWidth: n.maxWidth } : {}), ...(n.minHeight ? { minHeight: n.minHeight } : {}), ...(n.maxHeight ? { maxHeight: n.maxHeight } : {}),
    };
    const radii = n.rectangleCornerRadii?.length === 4 ? n.rectangleCornerRadii : Array(4).fill(num(n.cornerRadius)) as number[];
    const done = (node: DesignNode): string => { made.set(n.id, node.id); worlds.set(node.id, world); where.set(node.id, applyTo(world, { x: w / 2, y: h / 2 })); return node.id; };

    if (isFrame) {
      const layout = layoutOf(n);
      const id = done(edit.insert(createNode('frame', {
        ...props, ...strokeProps(n, w, h), fills: paints(n.fills, w, h), radius: radii as DesignNode['radius'], clip: n.clipsContent ?? false, ...(layout ? { layout } : {}),
        ...(layout && !props.sizeX && n.layoutSizingHorizontal === 'HUG' ? { sizeX: 'hug' as const } : {}), ...(layout && !props.sizeY && n.layoutSizingVertical === 'HUG' ? { sizeY: 'hug' as const } : {}),
        ...(!inInstance && n.type === 'COMPONENT' ? { component: true } : {}), ...(!inInstance && n.type === 'COMPONENT_SET' ? { variantSet: true } : {}),
      })));
      if (n.type === 'COMPONENT' && edit.nodes[parentId]?.variantSet) {
        const variant = Object.fromEntries((n.name ?? '').split(',').map((p) => p.split('=').map((s) => s.trim())).filter((p) => p.length === 2 && p[0] && p[1]));
        if (Object.keys(variant).length) edit.patch(id, { variant });
      }
      n.children?.forEach((k) => put(k, id, world, world, inInstance || n.type === 'INSTANCE'));
      if (n.type === 'INSTANCE' && !inInstance) instances.push({ id, figma: n });
      return id;
    }
    if (n.type === 'GROUP' || (n.type === 'BOOLEAN_OPERATION' && n.children?.length)) {
      const bool = n.type === 'BOOLEAN_OPERATION';
      const id = done(edit.insert(createNode('group', { ...props, ...(bool ? { ...strokeProps(n, w, h), fills: paints(n.fills, w, h), booleanOp: ({ SUBTRACT: 'subtract', INTERSECT: 'intersect', EXCLUDE: 'exclude' } as const)[n.booleanOperation as 'SUBTRACT'] ?? 'union' } : {}) })));
      const kids = n.children!.filter((k) => put(k, id, frame, world, inInstance));
      if (!kids.length || !edit.children(id).length) { edit.remove(id); return null; }
      return id;
    }
    if (n.type === 'TEXT') return done(edit.insert(createNode('text', { ...props, ...textProps(n, w, h) })));
    if (n.type === 'RECTANGLE') return done(edit.insert(createNode('rectangle', { ...props, ...strokeProps(n, w, h), fills: paints(n.fills, w, h), radius: radii as DesignNode['radius'] })));
    if (n.type === 'ELLIPSE') {
      const a = n.arcData;
      const sweep = a ? ((a.endingAngle - a.startingAngle) * 180) / Math.PI : 360;
      const partial = !!a && (Math.abs(sweep) < 359.9 || a.innerRadius > 0.001);
      return done(edit.insert(createNode('ellipse', { ...props, ...strokeProps(n, w, h), fills: paints(n.fills, w, h), ...(partial ? { arc: { start: round((Math.min(a!.startingAngle, a!.endingAngle) * 180) / Math.PI), sweep: round(Math.min(360, Math.abs(sweep))), innerRatio: round(Math.min(0.99, a!.innerRadius), 1000) } } : {}) })));
    }
    if (n.type === 'LINE') {
      const arrow = !!n.strokeCap && /ARROW|TRIANGLE/.test(n.strokeCap);
      return done(edit.insert(createNode('line', { ...props, ...strokeProps(n, w, h), height: 0, fills: [], strokeAlign: 'center', ...(arrow ? { arrowStart: true, arrowEnd: true } : {}) })));
    }
    const art = drawn(n, w, h);
    if (!art) { count--; return null; }
    const { shape } = shapeFrom(art.paths, art.evenOdd);
    const id = done(edit.insert(createNode('vector', { ...props, width: Math.max(1, props.width), height: Math.max(1, props.height), ...art.props, vector: shape })));
    // The points are counted from the corner of the layer, which may lie next to them.
    const net = art.net ?? fromPaths(art.paths);
    if (flipped) net.vertices.forEach((v) => { v.y = h - v.y; });
    if (flipped) net.segments.forEach((s) => { if (s.ao) s.ao = { x: s.ao.x, y: -s.ao.y }; if (s.bo) s.bo = { x: s.bo.x, y: -s.bo.y }; });
    setNetwork(edit, id, net, art.evenOdd);
    const now = edit.nodes[id];
    where.set(id, applyTo(worldMatrix(edit.nodes, id), { x: now.width / 2, y: now.height / 2 }));
    return id;
  };
  const worlds = new Map<string, Matrix>();
  const worldNow = (id: string): Matrix => worlds.get(id) ?? (edit.nodes[id] ? worldMatrix(edit.nodes, id) : IDENTITY_AT);
  const IDENTITY_AT: Matrix = [1, 0, 0, 1, 0, 0];

  const ids: string[] = [];
  const targets = new Map<string, string>();
  for (const { page, nodes } of tree.roots) {
    let target = pageId;
    if (pages) {
      target = targets.get(page) ?? newId();
      if (!targets.has(page)) {
        targets.set(page, target);
        const last = Object.values(edit.pages).map((p) => p.order).sort().at(-1) ?? null;
        edit.pages = { ...edit.pages, [target]: { id: target, name: page.slice(0, 120) || 'Figma', order: orderBetween(last, null), background: '#E7E5E1' } };
      }
    }
    const boxes = nodes.flatMap((n) => (n.absoluteBoundingBox ? [n.absoluteBoundingBox] : []));
    // On a page of its own everything stays where it was. Otherwise it lands where the person is looking.
    const shift: Matrix = pages || !boxes.length ? IDENTITY_AT : [1, 0, 0, 1, Math.round(at.x - Math.min(...boxes.map((b) => b.x))), Math.round(at.y - Math.min(...boxes.map((b) => b.y)))];
    origin = { x: shift[4], y: shift[5] };
    for (const n of nodes) {
      // The place of a top layer is told by its box; its own matrix may count from a frame that isn't here.
      const own = matrixOf(n.relativeTransform);
      const b = n.absoluteBoundingBox;
      const from = own && b ? boxAround(own, num(n.size?.x, b.width), num(n.size?.y, b.height)) : { x: 0, y: 0 };
      const top = own ? multiply(shift, [1, 0, 0, 1, num(b?.x) - from.x, num(b?.y) - from.y]) : shift;
      const moved = own ? n : { ...n, relativeTransform: [[1, 0, num(b?.x)], [0, 1, num(b?.y)]] };
      const id = put(moved, target, top, top, false);
      if (id) ids.push(id);
    }
  }

  for (const { id, figma } of instances) {
    const main = figma.componentId ? made.get(figma.componentId) : undefined;
    if (!main || !edit.nodes[main]?.component || loose.has(figma.id) || !link(edit, id, main, figma, made)) skip('figInstance');
  }
  const doc = edit.finish();
  const wrong = instances.filter(({ id }) => doc.nodes[id]?.instanceOf).filter(({ id }) => {
    const all = [id, ...below(doc, id)];
    return all.some((k) => { const want = where.get(k); if (!want) return true; const p = applyTo(worldMatrix(doc.nodes, k), { x: doc.nodes[k].width / 2, y: doc.nodes[k].height / 2 }); return Math.hypot(p.x - want.x, p.y - want.y) > 14; });
  }).map(({ figma }) => figma.id);
  return { result: { doc, ids, skipped, layers: count }, wrong };
}

const below = (doc: DesignDocument, id: string): string[] => Object.values(doc.nodes).filter((n) => n.parentId === id).flatMap((n) => [n.id, ...below(doc, n.id)]);

const CAN_DIFFER = ['text', 'runs', 'textStyle', 'fills', 'strokes', 'strokeWidth', 'strokeSides', 'strokeAlign', 'strokeDash', 'effects', 'radius', 'opacity', 'blendMode', 'visible', 'vector'] as const satisfies readonly (keyof DesignNode)[];
const bare = (v: unknown): string => JSON.stringify(v, (k, x: unknown) => (k === 'id' ? undefined : x)) ?? '';

/** Ties a copy to its component, when it has the very same layers. What looks different is kept as changed by hand. */
function link(edit: Edit, id: string, main: string, figma: FNode, made: Map<string, string>): boolean {
  // In Figma a layer in an instance is called after the instances it is in and the layer it comes from.
  const pairs: [string, string][] = [];
  const walk = (copyId: string, mainId: string, n: FNode): boolean => {
    const copies = edit.children(copyId);
    const mains = edit.children(mainId);
    if (copies.length !== mains.length) return false;
    const kids = (n.children ?? []).filter((k) => made.has(k.id));
    if (kids.length !== copies.length) return false;
    return mains.every((from, i) => {
      if (copies[i].type !== from.type || made.get(kids[i].id) !== copies[i].id) return false;
      pairs.push([copies[i].id, from.id]);
      return from.instanceOf ? false : walk(copies[i].id, from.id, kids[i]);
    });
  };
  if (!walk(id, main, figma)) return false;
  const differs = (copy: DesignNode, from: DesignNode, keys: readonly (keyof DesignNode)[]) => keys.filter((k) => bare(copy[k]) !== bare(from[k]));
  for (const [copy, from] of pairs) {
    const overrides = differs(edit.nodes[copy], edit.nodes[from], CAN_DIFFER);
    edit.patch(copy, { source: from, ...(overrides.length ? { overrides } : {}) });
  }
  const own = differs(edit.nodes[id], edit.nodes[main], [...CAN_DIFFER, 'width', 'height', 'sizeX', 'sizeY']);
  edit.patch(id, { instanceOf: main, component: undefined, ...(own.length ? { overrides: own } : {}) });
  return true;
}
