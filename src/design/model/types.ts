/**
 * The design document. Plain JSON: nothing in here may depend on the drawing engine,
 * so AI, exporters and a future renderer can all read the same file.
 *
 * Nodes live in one flat map and point at their parent. `order` is a fractional index,
 * so moving one layer only ever changes that layer (needed for multiplayer later).
 */
export const SCHEMA_VERSION = 1;

export type NodeType = 'frame' | 'group' | 'rectangle' | 'ellipse' | 'polygon' | 'line' | 'text' | 'vector';
export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
  | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference' | 'exclusion'
  | 'hue' | 'saturation' | 'color' | 'luminosity' | 'plus-lighter';

export interface GradientStop { offset: number; color: string }
export type ImageFit = 'fill' | 'fit' | 'stretch';

interface PaintBase {
  id: string; visible: boolean; opacity: number;
  /** How this fill mixes with the fills under it in the same layer. Missing means normal. */
  blendMode?: BlendMode;
}
/** Colors are #RRGGBB; transparency is always the separate `opacity`. Stops may be #RRGGBBAA. */
/** `style` links to a named color; `color` always holds the sRGB hex fallback, `oklch` optionally holds wide-gamut [L, C, H]. */
export interface SolidPaint extends PaintBase { type: 'solid'; color: string; style?: string; oklch?: [number, number, number] }
export interface GradientPaint extends PaintBase { type: 'linear' | 'radial' | 'angular' | 'diamond'; angle: number; stops: GradientStop[] }
/** Photo filters, from -1 to 1. See `adjust.ts`. */
export interface ImageAdjustments {
  exposure: number; contrast: number; saturation: number;
  highlights?: number; shadows?: number; vibrance?: number; temperature?: number; tint?: number;
  /** 1 is half a turn around the color wheel. */
  hue?: number;
  sharpen?: number; vignette?: number;
  /** Replaces brightness by colors, from dark to light: two make a duotone. */
  map?: { colors: string[]; amount: number };
  /** Black, middle and white, for all colors together or for one. See `tone.ts`. */
  levels?: Partial<Record<ToneChannel, ToneLevels>>;
  /** Points from 0,0 to 1,1 that a smooth line goes through. */
  curves?: Partial<Record<ToneChannel, Point[]>>;
  halftone?: Halftone;
  bokeh?: Bokeh;
}
export type ToneChannel = 'rgb' | 'r' | 'g' | 'b';
/** What becomes black, middle and white, and the darkest and lightest that come out. `mid` is a gamma. */
export interface ToneLevels { black: number; mid: number; white: number; low: number; high: number }
/** The picture as printed dots or lines. `color` prints cyan, magenta, yellow and black over each other. */
export interface Halftone { kind: 'dots' | 'lines' | 'color'; /** From one dot to the next, in px. */ size: number; angle: number; ink: string; paper: string }
/** Blur like a camera's: lights become round spots. `focus` keeps that much of the middle sharp. */
export interface Bokeh { radius: number; lights: number; focus: number }
/** `zoom`, `panX` and `panY` crop a filled image: pan runs from -1 to 1, 0 is centered. */
export interface ImagePaint extends PaintBase {
  type: 'image'; imageId: string; fit: ImageFit; zoom: number; panX: number; panY: number;
  flipX?: boolean; flipY?: boolean;
  adjust?: ImageAdjustments;
}
/** Procedural grain/noise fill (3.13), stackable with other fills. */
export interface NoisePaint extends PaintBase {
  type: 'noise';
  /** Grain strength 0..1 */
  amount: number;
  /** Grain dot scale in px (1..16) */
  size: number;
  /** True for monochrome grain, false for RGB color grain */
  mono: boolean;
}
/** Repeating pattern fill from an image or another frame in the document (3.13). */
export interface PatternPaint extends PaintBase {
  type: 'pattern';
  imageId?: string;
  sourceFrameId?: string;
  /** Tile scale factor (0.1..5) */
  scale: number;
  /** Gap between repeated tiles in px (0..200) */
  spacing: number;
  offsetX: number;
  offsetY: number;
  /** Shown once, as big as it has to be to cover the layer, instead of repeated. */
  cover?: boolean;
  /** Shown once and whole, as big as fits in the layer. */
  contain?: boolean;
}
export type Paint = SolidPaint | GradientPaint | ImagePaint | NoisePaint | PatternPaint;

export type Effect =
  | { id: string; type: 'drop-shadow' | 'inner-shadow'; visible: boolean; color: string; opacity: number; x: number; y: number; blur: number }
  /** Light around the layer or along its inside edge. `spread` makes it reach further before it fades. */
  | { id: string; type: 'outer-glow' | 'inner-glow'; visible: boolean; color: string; opacity: number; blur: number; spread: number }
  | { id: string; type: 'layer-blur' | 'background-blur'; visible: boolean; blur: number; progressive?: ProgressiveBlur }
  /** Grain over everything the layer shows, its shadows included. */
  | { id: string; type: 'texture'; visible: boolean; amount: number; size: number; mono: boolean; opacity: number };
/** Blur that grows along `angle` (180 is downward): none before `from`, full from `to` on, as parts of the layer. */
export interface ProgressiveBlur { angle: number; from: number; to: number }

export type StrokeAlign = 'inside' | 'center' | 'outside';
export type StrokeCap = 'butt' | 'round' | 'square';
export type StrokeJoin = 'miter' | 'round' | 'bevel';
export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude';
export type HConstraint = 'left' | 'right' | 'left-right' | 'center' | 'scale';
export type VConstraint = 'top' | 'bottom' | 'top-bottom' | 'center' | 'scale';

export type InteractionTrigger = 'click' | 'hover';
export type InteractionAction = 'navigate' | 'back' | 'overlay';
export type TransitionKind = 'instant' | 'dissolve' | 'slide-left' | 'slide-right' | 'slide-up';
export interface Interaction {
  id: string;
  trigger: InteractionTrigger;
  action: InteractionAction;
  targetFrameId?: string;
  transition: TransitionKind;
}

export type TextCase = 'none' | 'upper' | 'lower' | 'title';
export interface TextPathConfig {
  /** Target vector or ellipse layer id whose outline this text follows. Empty with `curve`. */
  targetId: string;
  /** Bends the line by itself: 1 is a full circle, -1 one from the inside. */
  curve?: number;
  /** With `curve`: how long the words are on one line, as last measured. */
  length?: number;
  /** Starting offset fraction (0..1) along the path. */
  offset: number;
  align: 'start' | 'center' | 'end';
  /** Reverses path direction to flip text onto the opposite side. */
  flip: boolean;
}
export interface OpenTypeFeatures {
  ligatures?: boolean;
  tabularNums?: boolean;
  oldstyleNums?: boolean;
  smallCaps?: boolean;
  /** Stylistic set index 1..20 (ss01..ss20). */
  stylisticSet?: number;
  /** Any other feature by its tag, like `swsh`, `salt` or `cv05`. The number picks the alternate; 0 turns it off. */
  tags?: Record<string, number>;
}
export interface TextStyle {
  fontFamily: string;
  fontWeight: number;
  fontSize: number;
  /** Multiple of the font size, like unitless CSS line-height. */
  lineHeight: number;
  letterSpacing: number;
  align: 'left' | 'center' | 'right';
  verticalAlign: 'top' | 'middle' | 'bottom';
  italic: boolean;
  decoration: 'none' | 'underline' | 'line-through';
  textCase?: TextCase;
  /** OpenType feature toggles (ligatures, tabular/oldstyle figures, small caps, stylistic sets). */
  openType?: OpenTypeFeatures;
  /** Variable font axis values keyed by 4-letter OpenType tag (wght, wdth, slnt, opsz, custom). */
  fontAxes?: Record<string, number>;
  /** Every paragraph is a list item, unless its letters say otherwise. */
  list?: 'bullet' | 'number' | 'none';
  /** Extra room between paragraphs, in px. */
  paragraphSpacing?: number;
  /** Cuts the text off with "…" after this many lines. */
  maxLines?: number;
  /** Upright letters under each other, with columns from the right or from the left. */
  vertical?: 'rl' | 'lr';
}

export interface ComponentPropDef {
  id: string;
  name: string;
  kind: 'text' | 'boolean';
  targetNodeId: string;
}

export type Sizing = 'fixed' | 'hug' | 'fill';

/** Same meaning as CSS flexbox (`mode: 'flex'` or omitted) or 2D CSS grid (`mode: 'grid'`). */
export interface AutoLayout {
  mode?: 'flex' | 'grid';
  direction: 'row' | 'column';
  /** Number of equal columns when `mode === 'grid'` (default 2, 1..24). */
  columns?: number;
  gap: number;
  /** Vertical row gap when `mode === 'grid'` (defaults to `gap`). */
  rowGap?: number;
  /** Top, right, bottom, left. */
  padding: [number, number, number, number];
  justify: 'start' | 'center' | 'end' | 'between';
  align: 'start' | 'center' | 'end';
  wrap: boolean;
}

export type TextLook = Pick<TextStyle, 'fontFamily' | 'fontWeight' | 'fontSize' | 'lineHeight' | 'letterSpacing' | 'italic'>;

/** What can differ between stretches of one text layer. `color` replaces the layer's fill there. */
export type TextRunLook = Partial<Pick<TextStyle, 'fontFamily' | 'fontWeight' | 'fontSize' | 'italic' | 'letterSpacing' | 'decoration' | 'openType' | 'list'>> & { color?: string };
/** From `start` up to, not including, `end`, counted like JavaScript strings. */
export interface TextRun { start: number; end: number; look: TextRunLook }

export interface StyleMode { id: string; name: string; order: string }
export interface ColorStyle {
  id: string;
  name: string;
  order: string;
  values: Record<string, string>;
  /** Optional per-mode alias to another ColorStyle id (semantic → primitive). */
  aliases?: Record<string, string>;
}
export interface NamedTextStyle {
  id: string; name: string; order: string; look: TextLook;
  /** What the style leaves to the text itself. Missing means letter spacing, as long as the style has none. See `looseOf`. */
  loose?: LooseLook[];
}
export type LooseLook = 'fontWeight' | 'letterSpacing';
export type NumberTokenGroup = 'spacing' | 'radius';
export interface NumberToken {
  id: string;
  name: string;
  group: NumberTokenGroup;
  order: string;
  value: number;
  /** Optional alias to another NumberToken id in the same group. */
  aliasOf?: string;
}
export interface ShadowToken {
  id: string;
  name: string;
  order: string;
  effects: Effect[];
  /** Optional alias to another ShadowToken id. */
  aliasOf?: string;
}
export interface BooleanToken {
  id: string;
  name: string;
  order: string;
  /** Boolean value per mode. */
  values: Record<string, boolean>;
  /** Optional per-mode alias to another BooleanToken id. */
  aliases?: Record<string, string>;
}
export interface DesignStyles {
  modes: Record<string, StyleMode>;
  colors: Record<string, ColorStyle>;
  texts: Record<string, NamedTextStyle>;
  numbers?: Record<string, NumberToken>;
  shadows?: Record<string, ShadowToken>;
  booleans?: Record<string, BooleanToken>;
}

/** Optional bindings to spacing, radius, shadow, or boolean visibility tokens. Resolved values always stay on the node. */
export interface NodeTokenRefs {
  radius?: string;
  gap?: string;
  padding?: [string?, string?, string?, string?];
  shadow?: string;
  visible?: string;
}

export type PrintUnit = 'px' | 'mm' | 'cm' | 'in';
/** The real size of a frame, and lines to keep to that are never exported. */
export interface PrintSettings {
  unit: PrintUnit;
  /** How many px of the design make an inch. */
  dpi: number;
  /** In px, from the edge inward. */
  margin?: number;
  safe?: number;
  /** In mm, how far color runs past where the paper is cut. */
  bleed?: number;
}
/** How a table looks; see `table.ts`. */
export interface TableLook { header: boolean; borders: 'all' | 'rows' | 'none'; line: string; headFill: string; headText: string }
export type ChartKind = 'bar' | 'line' | 'area' | 'pie' | 'donut';
/** What a chart is drawn from; see `charts.ts`. */
export interface ChartSpec {
  kind: ChartKind;
  /** As typed. The first row names the series, the first column the labels. */
  data: string[][];
  colors: string[];
  legend: boolean; grid: boolean; values: boolean; smooth: boolean;
  /** One series only: every bar gets a color of its own. */
  varied?: boolean;
  ink: string; paper: string; font: string;
}
export interface QrSpec { text: string; /** How much of it may be damaged or covered: 7, 15, 25 or 30%. */ level: 'L' | 'M' | 'Q' | 'H'; /** Squares with soft corners. */ soft: boolean; /** On white, with the empty edge that scanners need. Codes from before this have none. */ quiet?: boolean }

/** One way a layer gets exported, kept with the layer. */
export interface ExportSetting { id: string; format: 'png' | 'jpg' | 'webp' | 'svg' | 'pdf'; scale: number; /** Goes after the name, like "@2x". */ suffix: string }

export type TextFxKind = 'shadow' | 'lift' | 'outline' | 'neon' | 'echo' | 'splice' | 'glitch';
export interface TextFx {
  kind: TextFxKind;
  /** The color of the words without it. */
  own: SolidPaint;
  /** Colors picked instead of the ones that come with it. */
  line?: string; shade?: string; second?: string;
  /** How strong it is; 1 is as it comes. */
  size?: number;
}

/** Draws a layer several times. See `repeat.ts`. */
export interface Repeat {
  kind: 'linear' | 'radial';
  count: number;
  /** From one copy to the next, or from the layer to the middle of the circle. */
  spacing: number;
  /** Degrees: which way the row goes (0 is right, 90 is down), or how much of the circle is used. */
  angle: number;
  /** Copies around a circle stay upright instead of turning along. */
  upright?: boolean;
}

/** Columns to line things up with. Only a guide, never exported. */
export interface ColumnGrid { columns: number; gutter: number; margin: number }

export interface DesignNode {
  id: string;
  type: NodeType;
  name: string;
  /** A page id or the id of a frame or group. */
  parentId: string;
  order: string;
  /** Top-left of the unrotated box, in the parent's space. Rotation turns around the box center. */
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  /** The point a layer is turned around by hand, as parts of its box. Missing means the middle. `x` and `y` still count from the middle. */
  pivot?: Point;
  /** Slant in degrees, like CSS `skew()`, inside the rotation. */
  skewX?: number;
  skewY?: number;
  /** Bends everything in the layer. The box stays the layout box; the bend happens inside it. */
  warp?: Warp;
  /** Width and height keep their proportion when resized. */
  lockRatio?: boolean;
  opacity: number;
  blendMode: BlendMode;
  visible: boolean;
  locked: boolean;
  /** Painted first to last, so the last fill is on top. */
  fills: Paint[];
  strokes: Paint[];
  strokeWidth: number;
  /** Optional per-side stroke widths [top, right, bottom, left] for frames & rectangles. */
  strokeSides?: [number, number, number, number];
  strokeAlign: StrokeAlign;
  strokeDash: number;
  strokeCap?: StrokeCap;
  strokeJoin?: StrokeJoin;
  /** Top-left, top-right, bottom-right, bottom-left. */
  radius: [number, number, number, number];
  effects: Effect[];
  constraints: { h: HConstraint; v: VConstraint };
  /** Frames only. */
  clip?: boolean;
  /** Frames only: lines up the children by itself. */
  layout?: AutoLayout;
  /** `hug` is for frames, `fill` for layers inside auto layout. Missing means fixed. */
  sizeX?: Sizing;
  sizeY?: Sizing;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  grid?: ColumnGrid;
  /** Frames only: shows named colors in this mode. */
  mode?: string;
  /** Stays out of the parent's auto layout. */
  absolute?: boolean;
  /** This frame is a component. */
  component?: boolean;
  /** Exposed text & boolean properties on a main component. */
  componentProps?: ComponentPropDef[];
  /** This frame holds versions of one component. */
  variantSet?: boolean;
  /** Components in such a frame: which version this is. */
  variant?: Record<string, string>;
  /** This frame is a copy that follows the component with this id. */
  instanceOf?: string;
  /** Inside an instance: the layer of the component this one follows. */
  source?: string;
  /** Inside an instance: settings that were changed by hand. */
  overrides?: (keyof DesignNode)[];
  /** Frame inside a component (or its instance copy) whose children can be replaced freely. */
  slot?: boolean;
  /** On a slot frame inside an instance: true once slot content was customized by hand. */
  slotOverridden?: boolean;
  /** Polygons only. `starRatio` below 1 makes a star. */
  sides?: number;
  starRatio?: number;
  /** Ellipses only: arc/pie/donut slice (`start` & `sweep` in degrees, `innerRatio` 0..0.99). */
  arc?: { start: number; sweep: number; innerRatio: number };
  /** Lines only. */
  arrowStart?: boolean;
  arrowEnd?: boolean;
  /** Vectors only. */
  vector?: VectorShape;
  /** Frames only: size on paper, margins and bleed. */
  print?: PrintSettings;
  exports?: ExportSetting[];
  /** Frames only: this one is a table. */
  table?: TableLook;
  /** Frames only: this one is a chart, and its layers are drawn from this. */
  chart?: ChartSpec;
  /** Vectors only: this one is a QR code. */
  qr?: QrSpec;
  /** Frames only: this one is an icon from the library, with a line of this thickness on a grid of 24. */
  icon?: { set: string; name: string; weight: number };
  /** The ready-made look a text has, to change as one. Its fills, strokes and shadows are made from this. */
  fx?: TextFx;
  /** The dark color of a text that was made to glow in a bright one. */
  neonBase?: string;
  /** Drawn more than once, in a row or around a circle. */
  repeat?: Repeat;
  /** A place for a picture: shows a hint until it has one. */
  placeholder?: boolean;
  /** Only lets the layers above it, in the same frame or group, show where this one is. */
  mask?: boolean;
  /** Masks only: `luminance` shows by brightness, light parts show and dark parts hide. Missing means by shape. */
  maskMode?: 'alpha' | 'luminance';
  /** Masks only: shows what would be hidden, and hides the rest. */
  maskInvert?: boolean;
  /** Masks only: keeps the mask but doesn't use it. */
  maskOff?: boolean;
  /** Shows only on the nearest layer below that isn't clipped itself (a clipping mask). */
  clipBelow?: boolean;
  /** Groups only: non-destructive boolean operation combining child shapes live until flattened. */
  booleanOp?: BooleanOp;
  /** Text only. */
  text?: string;
  textStyle?: TextStyle;
  /** Stretches that look different from `textStyle`. */
  runs?: TextRun[];
  /** Named text style this layer follows. */
  textStyleId?: string;
  textResize?: 'auto-width' | 'auto-height' | 'fixed';
  /** Optional curved path attachment (text follows a vector or ellipse outline). */
  textPath?: TextPathConfig;
  /** Optional token bindings (spacing, radius, shadow). Resolved values stay on the node. */
  tokenRefs?: NodeTokenRefs;
  /** Optional prototype interactions (click/hover navigate, back, overlay). */
  interactions?: Interaction[];
  /** Cross-file Space Component Library origin metadata. */
  libraryRef?: { componentId: string; version: number };
}

/**
 * Handles spread over the layer, row by row, as parts of its width and height, so resizing keeps the
 * shape. 2 x 2 is a perspective; 3 x 3 and 4 x 4 bend smoothly through every handle.
 */
export interface Warp { cols: number; rows: number; points: Point[]; /** Which ready-made bend this is, until a handle is moved. */ preset?: string; amount?: number }

/** A point of a drawn shape. The curve handles are offsets from the point. */
export interface VectorPoint {
  x: number; y: number; in?: Point; out?: Point;
  /** How thick the stroke is here, as a multiple of the layer's stroke width. Missing means 1. */
  w?: number;
}
export interface VectorPath { closed: boolean; points: VectorPoint[] }
export interface VectorShape {
  /** Size the points were drawn at; the layer's own size stretches them. */
  width: number;
  height: number;
  paths: VectorPath[];
  evenOdd?: boolean;
  /** Only there when `paths` can't say it: points where lines branch, or areas with a color of their own. See `network.ts`. */
  network?: VectorNetwork;
}
export interface NetVertex { id: number; x: number; y: number; /** As in `VectorPoint`. */ w?: number }
/** A line between two points. The curve handles are offsets from the point at that end. */
export interface NetSegment { id: number; a: number; b: number; ao?: Point; bo?: Point }
/** A closed area, known by the lines around it. An empty list of fills leaves it open. */
export interface NetRegion { around: number[]; fills: Paint[] }
export interface VectorNetwork { vertices: NetVertex[]; segments: NetSegment[]; regions: NetRegion[] }

export interface PageGuide { id: string; axis: 'x' | 'y'; at: number }
export interface DesignPage { id: string; name: string; order: string; background: string; guides?: PageGuide[] }

export interface DesignImage {
  id: string;
  width: number;
  height: number;
  name: string;
  /** Bytes are kept outside the document; this is the uploaded copy once there is one. */
  storageId?: string;
  /** A picture that comes with the editor, by name. Never uploaded. */
  asset?: string;
  /** Whose photo it is, for one from the photo search. */
  credit?: ImageCredit;
}
export interface ImageCredit { title: string; by: string; license: string; licenseUrl: string; source: string }

export interface DesignDocument {
  schemaVersion: number;
  id: string;
  name: string;
  pages: Record<string, DesignPage>;
  nodes: Record<string, DesignNode>;
  images: Record<string, DesignImage>;
  styles: DesignStyles;
  /** Revision of the Space Design System tokens this file last synced with. */
  spaceTokensRevision?: number;
}

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; width: number; height: number }
