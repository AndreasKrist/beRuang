/**
 * The design document. Plain JSON: nothing in here may depend on the drawing engine,
 * so AI, exporters and a future renderer can all read the same file.
 *
 * Nodes live in one flat map and point at their parent. `order` is a fractional index,
 * so moving one layer only ever changes that layer (needed for multiplayer later).
 */
export const SCHEMA_VERSION = 1;

export type NodeType = 'frame' | 'group' | 'rectangle' | 'ellipse' | 'polygon' | 'line' | 'text';
export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
  | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference' | 'exclusion';

export interface GradientStop { offset: number; color: string }
export type ImageFit = 'fill' | 'fit' | 'stretch';

interface PaintBase { id: string; visible: boolean; opacity: number }
/** Colors are #RRGGBB; transparency is always the separate `opacity`. Stops may be #RRGGBBAA. */
export interface SolidPaint extends PaintBase { type: 'solid'; color: string }
export interface GradientPaint extends PaintBase { type: 'linear' | 'radial'; angle: number; stops: GradientStop[] }
/** `zoom`, `panX` and `panY` crop a filled image: pan runs from -1 to 1, 0 is centered. */
export interface ImagePaint extends PaintBase {
  type: 'image'; imageId: string; fit: ImageFit; zoom: number; panX: number; panY: number;
}
export type Paint = SolidPaint | GradientPaint | ImagePaint;

export type Effect =
  | { id: string; type: 'drop-shadow' | 'inner-shadow'; visible: boolean; color: string; opacity: number; x: number; y: number; blur: number }
  | { id: string; type: 'layer-blur'; visible: boolean; blur: number };

export type StrokeAlign = 'inside' | 'center' | 'outside';
export type HConstraint = 'left' | 'right' | 'left-right' | 'center' | 'scale';
export type VConstraint = 'top' | 'bottom' | 'top-bottom' | 'center' | 'scale';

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
}

export type Sizing = 'fixed' | 'hug' | 'fill';

/** Same meaning as CSS flexbox: justify runs along the direction, align across it. */
export interface AutoLayout {
  direction: 'row' | 'column';
  gap: number;
  /** Top, right, bottom, left. */
  padding: [number, number, number, number];
  justify: 'start' | 'center' | 'end' | 'between';
  align: 'start' | 'center' | 'end';
  wrap: boolean;
}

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
  opacity: number;
  blendMode: BlendMode;
  visible: boolean;
  locked: boolean;
  /** Painted first to last, so the last fill is on top. */
  fills: Paint[];
  strokes: Paint[];
  strokeWidth: number;
  strokeAlign: StrokeAlign;
  strokeDash: number;
  /** Top-left, top-right, bottom-right, bottom-left. */
  radius: [number, number, number, number];
  effects: Effect[];
  constraints: { h: HConstraint; v: VConstraint };
  /** Frames only. */
  clip?: boolean;
  /** Frames only: lines up the children by itself. */
  layout?: AutoLayout;
  /** `hug` is for frames with auto layout, `fill` for layers inside one. Missing means fixed. */
  sizeX?: Sizing;
  sizeY?: Sizing;
  /** Stays out of the parent's auto layout. */
  absolute?: boolean;
  /** This frame is a component. */
  component?: boolean;
  /** This frame is a copy that follows the component with this id. */
  instanceOf?: string;
  /** Inside an instance: the layer of the component this one follows. */
  source?: string;
  /** Inside an instance: settings that were changed by hand. */
  overrides?: (keyof DesignNode)[];
  /** Polygons only. `starRatio` below 1 makes a star. */
  sides?: number;
  starRatio?: number;
  /** Lines only. */
  arrowStart?: boolean;
  arrowEnd?: boolean;
  /** Text only. */
  text?: string;
  textStyle?: TextStyle;
  textResize?: 'auto-width' | 'auto-height' | 'fixed';
}

export interface DesignPage { id: string; name: string; order: string; background: string }

export interface DesignImage {
  id: string;
  width: number;
  height: number;
  name: string;
  /** Bytes are kept outside the document; this is the uploaded copy once there is one. */
  storageId?: string;
}

export interface DesignDocument {
  schemaVersion: number;
  id: string;
  name: string;
  pages: Record<string, DesignPage>;
  nodes: Record<string, DesignNode>;
  images: Record<string, DesignImage>;
}

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; width: number; height: number }
