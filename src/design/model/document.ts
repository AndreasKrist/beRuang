import { plainStyle } from './paragraphs.ts';
import { isOnPath, resolveTextPathInLocalSpace, textPathBox } from './textPath.ts';
import { followComponents, instanceRoot, recordOverrides } from './components.ts';
import { arrangeFrame, hugs } from './layout.ts';
import { isNetwork } from './network.ts';
import { isWarp } from './warp.ts';
import { byOrder, orderBetween } from './order.ts';
import { applyColors, applyTextStyles, applyTokens, emptyStyles } from './styles.ts';
import { IDENTITY, localMatrix, multiply, transformRect, type Matrix } from './geometry.ts';
import {
  SCHEMA_VERSION,
  type DesignDocument, type DesignNode, type DesignPage, type NodeType, type Paint, type Point, type Rect, type TextStyle,
} from './types.ts';

export type Nodes = Record<string, DesignNode>;

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

export const solid = (color: string, opacity = 1): Paint => ({ id: newId(), type: 'solid', color, opacity, visible: true });
export const hasChildren = (n: Pick<DesignNode, 'type'>): boolean => n.type === 'frame' || n.type === 'group';

export const DEFAULT_TEXT: TextStyle = {
  fontFamily: 'Inter', fontWeight: 400, fontSize: 24, lineHeight: 1.3, letterSpacing: 0,
  align: 'left', verticalAlign: 'top', italic: false, decoration: 'none',
};

export const BASE_NAMES: Record<NodeType, string> = {
  frame: 'Frame', group: 'Group', rectangle: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', line: 'Line', text: 'Text', vector: 'Vector',
};

export type NodeProps = Partial<Omit<DesignNode, 'textStyle'>> & { textStyle?: Partial<TextStyle>; parentId: string; order: string };

export function createNode(type: NodeType, props: NodeProps): DesignNode {
  const line = type === 'line';
  const { textStyle, ...rest } = props;
  const node: DesignNode = {
    id: newId(), type, name: BASE_NAMES[type],
    x: 0, y: 0, width: 100, height: line ? 0 : 100, rotation: 0,
    opacity: 1, blendMode: 'normal', visible: true, locked: false,
    fills: type === 'group' || line ? [] : [solid(type === 'frame' ? '#FFFFFF' : type === 'text' ? '#16161A' : '#D5CEBE')],
    strokes: line ? [solid('#16161A')] : [],
    strokeWidth: line ? 2 : 1, strokeAlign: line ? 'center' : 'inside', strokeDash: 0,
    radius: [0, 0, 0, 0], effects: [], constraints: { h: 'left', v: 'top' },
    ...rest,
  };
  if (type === 'frame') node.clip = props.clip ?? true;
  if (type === 'polygon') { node.sides = props.sides ?? 3; node.starRatio = props.starRatio ?? 1; }
  if (type === 'text') {
    node.text = props.text ?? '';
    node.textStyle = { ...DEFAULT_TEXT, ...textStyle };
    node.textResize = props.textResize ?? 'auto-width';
  }
  return node;
}

export function createDocument(name: string, id = newId(), pageName = 'Page 1'): DesignDocument {
  const page: DesignPage = { id: newId(), name: pageName, order: orderBetween(null, null), background: '#E7E5E1' };
  return { schemaVersion: SCHEMA_VERSION, id, name, pages: { [page.id]: page }, nodes: {}, images: {}, styles: emptyStyles() };
}

export const sortedPages = (doc: Pick<DesignDocument, 'pages'>): DesignPage[] => Object.values(doc.pages).sort(byOrder);

const indexes = new WeakMap<Nodes, Map<string, DesignNode[]>>();
const NONE: DesignNode[] = [];

function buildIndex(nodes: Nodes): Map<string, DesignNode[]> {
  const index = new Map<string, DesignNode[]>();
  for (const id in nodes) {
    const n = nodes[id];
    const list = index.get(n.parentId);
    if (list) list.push(n); else index.set(n.parentId, [n]);
  }
  for (const list of index.values()) list.sort(byOrder);
  return index;
}

/**
 * Children from back to front. The order is kept per document. An Edit changes its nodes in place, so it
 * drops what was kept on every change: without that, a tool that looks at the layers while editing would
 * leave the old list behind for the finished document, on the canvas and in the layer panel.
 */
export function childrenOf(nodes: Nodes, parentId: string): DesignNode[] {
  let index = indexes.get(nodes);
  if (!index) indexes.set(nodes, index = buildIndex(nodes));
  return index.get(parentId) ?? NONE;
}

/** Every frame or group above a node, nearest first, ending with the page. */
export function ancestorsOf(nodes: Nodes, id: string): string[] {
  const out: string[] = [];
  for (let n = nodes[id]; n; n = nodes[n.parentId]) out.push(n.parentId);
  return out;
}

/** Frames that can fill these layers as a pattern: not the layers themselves, nor a frame they are in. */
export function patternSources(nodes: Nodes, ids: string[]): DesignNode[] {
  const off = new Set(ids.flatMap((id) => [id, ...ancestorsOf(nodes, id)]));
  return Object.values(nodes).filter((n) => n.type === 'frame' && !off.has(n.id)).sort((a, b) => a.name.localeCompare(b.name));
}

export const pageOf = (nodes: Nodes, id: string): string => ancestorsOf(nodes, id).at(-1) ?? '';

export function worldMatrix(nodes: Nodes, id: string): Matrix {
  let m = IDENTITY;
  for (let n = nodes[id]; n; n = nodes[n.parentId]) m = multiply(localMatrix(n), m);
  return m;
}

export function worldRotation(nodes: Nodes, id: string): number {
  let r = 0;
  for (let n = nodes[id]; n; n = nodes[n.parentId]) r += n.rotation;
  return r;
}

export const worldBounds = (nodes: Nodes, id: string): Rect =>
  transformRect(worldMatrix(nodes, id), { x: 0, y: 0, width: nodes[id].width, height: nodes[id].height });

/** Drops ids whose frame or group is also in the list, and returns the rest back to front. */
export function topLevel(nodes: Nodes, ids: Iterable<string>): string[] {
  const set = new Set(ids);
  const kept = [...set].filter((id) => nodes[id] && !ancestorsOf(nodes, id).some((a) => set.has(a)));
  if (kept.length < 2) return kept;
  const paths = new Map(kept.map((id) =>
    [id, [nodes[id], ...ancestorsOf(nodes, id).map((a) => nodes[a]).filter(Boolean)].reverse()] as const));
  return kept.sort((a, b) => {
    const pa = paths.get(a)!;
    const pb = paths.get(b)!;
    for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
      if (pa[i].id !== pb[i].id) return byOrder(pa[i], pb[i]);
    }
    return pa.length - pb.length;
  });
}

export const isLocked = (nodes: Nodes, id: string): boolean =>
  !!nodes[id]?.locked || ancestorsOf(nodes, id).some((a) => nodes[a]?.locked);

/** Leaves out everything `parseDocument` fills in by itself, which makes a typical file about half the size. */
export function packDocument(doc: DesignDocument): unknown {
  const nodes: Record<string, unknown> = {};
  const bases = new Map<NodeType, Record<string, unknown>>();
  for (const n of Object.values(doc.nodes)) {
    let base = bases.get(n.type);
    if (!base) {
      const { fills: _f, strokes, ...rest } = createNode(n.type, { parentId: '', order: '' });
      bases.set(n.type, base = { ...rest, ...(strokes.length ? {} : { strokes }) });
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(n)) {
      if (key === 'id') continue;
      if (key === 'type' || !(key in base) || JSON.stringify(value) !== JSON.stringify(base[key])) out[key] = value;
    }
    nodes[n.id] = out;
  }
  return { ...doc, nodes };
}

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/**
 * Opens a saved file. Throws when it isn't a design or was made by a newer version;
 * repairs what it safely can, so one bad layer never blocks the rest.
 */
export function parseDocument(input: unknown): DesignDocument {
  const raw = input as DesignDocument;
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.pages || !raw.nodes) throw new Error('not-a-design');
  if (num(raw.schemaVersion, 0) > SCHEMA_VERSION) throw new Error('newer-version');
  const nodes: Nodes = {};
  for (const [id, n] of Object.entries(raw.nodes)) {
    if (!n || !(n.type in BASE_NAMES) || typeof n.parentId !== 'string') continue;
    const base = createNode(n.type, { parentId: n.parentId, order: n.order || 'V' });
    const node: DesignNode = { ...base, ...n, id, order: n.order || 'V' };
    for (const key of ['x', 'y', 'width', 'height', 'rotation', 'opacity', 'strokeWidth', 'strokeDash'] as const) {
      node[key] = num(n[key], base[key]);
    }
    if (!Array.isArray(node.fills)) node.fills = [];
    if (!Array.isArray(node.strokes)) node.strokes = [];
    if (!Array.isArray(node.effects)) node.effects = [];
    if (!Array.isArray(node.radius) || node.radius.length !== 4) node.radius = [0, 0, 0, 0];
    if (n.type === 'text') node.textStyle = { ...DEFAULT_TEXT, ...n.textStyle };
    if (n.warp && !isWarp(n.warp)) node.warp = undefined;
    if (n.vector?.network && !isNetwork(n.vector.network)) node.vector = { ...n.vector, network: undefined };
    if (n.type === 'vector' && !(n.vector?.width && n.vector.height && Array.isArray(n.vector.paths))) continue;
    nodes[id] = node;
  }
  // Keep only layers that can be reached from a page (drops orphans and loops).
  const reachable: Nodes = {};
  const walk = (parent: string) => childrenOf(nodes, parent).forEach((n) => {
    if (reachable[n.id]) return;
    reachable[n.id] = n;
    if (hasChildren(n)) walk(n.id);
  });
  Object.keys(raw.pages).forEach(walk);
  const rawStyles = raw.styles && Object.keys(raw.styles.modes ?? {}).length
    ? { ...emptyStyles(), ...raw.styles, numbers: raw.styles.numbers ?? {}, shadows: raw.styles.shadows ?? {}, booleans: raw.styles.booleans ?? {} }
    : emptyStyles();
  const doc: DesignDocument = {
    schemaVersion: SCHEMA_VERSION, id: raw.id, name: raw.name || 'Untitled', pages: raw.pages, nodes: reachable, images: raw.images ?? {},
    styles: rawStyles,
    ...(typeof raw.spaceTokensRevision === 'number' && Number.isFinite(raw.spaceTokensRevision) ? { spaceTokensRevision: raw.spaceTokensRevision } : {}),
  };
  return Object.keys(doc.pages).length ? doc : { ...createDocument(doc.name, doc.id), images: doc.images, styles: doc.styles, ...(doc.spaceTokensRevision !== undefined ? { spaceTokensRevision: doc.spaceTokensRevision } : {}) };
}

export type TextMeasure = (node: DesignNode) => { width: number; height: number } | null;

/**
 * One edit in progress. Every change to a design goes through here, whether it comes from
 * the mouse, the properties panel or (later) AI, so undo always covers all of it.
 * Untouched layers keep their identity, which keeps history cheap and lets the renderer cache.
 */
export class Edit {
  nodes: Nodes;
  pages: DesignDocument['pages'];
  images: DesignDocument['images'];
  styles: DesignDocument['styles'];
  name: string;
  spaceTokensRevision?: number;
  readonly base: DesignDocument;
  readonly measure?: TextMeasure;
  private touched = new Set<string>();
  private seen = new Set<string>();
  private index: Map<string, DesignNode[]> | null = null;

  constructor(base: DesignDocument, measure?: TextMeasure) {
    this.base = base;
    this.measure = measure;
    this.nodes = { ...base.nodes };
    this.pages = base.pages;
    this.images = base.images;
    this.styles = base.styles;
    this.name = base.name;
    this.spaceTokensRevision = base.spaceTokensRevision;
  }

  children(parentId: string): DesignNode[] {
    this.index ??= buildIndex(this.nodes);
    return (this.index.get(parentId) ?? NONE).map((n) => this.nodes[n.id]);
  }

  descendants(id: string): DesignNode[] {
    return this.children(id).flatMap((c) => [c, ...this.descendants(c.id)]);
  }

  patch(id: string, change: Partial<DesignNode>): void {
    const node = this.nodes[id];
    if (!node) return;
    const keys = Object.keys(change) as (keyof DesignNode)[];
    if (keys.every((k) => Object.is(node[k], change[k]))) return;
    this.nodes[id] = { ...node, ...change };
    indexes.delete(this.nodes);
    this.touched.add(id);
    if ('parentId' in change || 'order' in change) {
      this.index = null;
      this.touched.add(node.parentId);
    }
  }

  /** Marks a layer to be measured again without changing it. */
  /** Texts that keep their top left corner this time, whichever way their box grows. */
  readonly cornered = new Set<string>();

  touch(id: string): void {
    this.touched.add(id);
  }

  insert(node: DesignNode): DesignNode {
    this.nodes[node.id] = node;
    indexes.delete(this.nodes);
    this.touched.add(node.id);
    this.index = null;
    return node;
  }

  remove(id: string): void {
    const node = this.nodes[id];
    if (!node) return;
    for (const child of this.children(id)) this.remove(child.id);
    delete this.nodes[id];
    indexes.delete(this.nodes);
    this.touched.add(id);
    this.touched.add(node.parentId);
    this.index = null;
  }

  patchPage(id: string, change: Partial<DesignPage>): void {
    this.pages = { ...this.pages, [id]: { ...this.pages[id], ...change } };
  }

  topOrder(parentId: string): string {
    return orderBetween(this.children(parentId).at(-1)?.order ?? null, null);
  }

  finish(): DesignDocument {
    this.dropStaleSizing();
    recordOverrides(this, [...this.touched]);
    applyTextStyles(this, [...this.touched]);
    applyTokens(this, [...this.touched]);
    this.settle();
    // Instances follow their component, which can in turn change a component they are part of.
    let recent = this.touched;
    for (let round = 0; round < 8 && recent.size; round++) {
      this.touched = new Set();
      if (!followComponents(this, recent)) { this.touched = recent; break; }
      this.settle();
      const changed = [...this.touched].filter((id) => !recent.has(id));
      this.touched = new Set([...recent, ...this.touched]);
      // Only components reached for the first time still have instances to update.
      recent = new Set(changed.filter((id) => this.nodes[id]));
      if (!recent.size) break;
      this.seen = new Set([...this.seen, ...this.touched]);
    }
    this.touched = new Set([...this.seen, ...this.touched]);
    applyColors(this, [...this.touched]);
    const { base } = this;
    const sameNodes = [...this.touched].every((id) => this.nodes[id] === base.nodes[id]);
    if (sameNodes && this.pages === base.pages && this.images === base.images && this.styles === base.styles && this.name === base.name && this.spaceTokensRevision === base.spaceTokensRevision) return base;
    return {
      ...base,
      name: this.name,
      pages: this.pages,
      images: this.images,
      styles: this.styles,
      nodes: sameNodes ? base.nodes : this.nodes,
      ...(this.spaceTokensRevision !== undefined ? { spaceTokensRevision: this.spaceTokensRevision } : {}),
    };
  }

  private settle(): void {
    this.fitText();
    this.fitTextPaths();
    this.fitContainers();
  }

  /** Filling a parent only means something inside auto layout, and following a component only inside an instance. */
  private dropStaleSizing(): void {
    for (const id of [...this.touched]) {
      const n = this.nodes[id];
      if (!n) continue;
      if (n.source && !instanceRoot(this.nodes, id)) this.patch(id, { source: undefined, overrides: undefined });
      if (this.nodes[n.parentId]?.layout) {
        // Text that fills its parent takes that size instead of its own.
        if (n.type === 'text' && n.sizeY === 'fill' && n.textResize !== 'fixed') this.patch(id, { textResize: 'fixed' });
        else if (n.type === 'text' && n.sizeX === 'fill' && n.textResize === 'auto-width') this.patch(id, { textResize: 'auto-height' });
        continue;
      }
      if (n.absolute) this.patch(id, { absolute: undefined });
      if (n.sizeX === 'fill') this.patch(id, { sizeX: undefined });
      if (n.sizeY === 'fill') this.patch(id, { sizeY: undefined });
    }
  }

  private fitText(): void {
    if (!this.measure) return;
    for (const id of [...this.touched]) {
      const n = this.nodes[id];
      if (n?.type === 'text' && n.textResize === 'fixed') this.growFixed(n);
      if (n?.type !== 'text' || n.textResize === 'fixed' || resolveTextPathInLocalSpace(this.nodes, n)) continue;
      const size = this.measure(n);
      if (!size) continue;
      const { vertical } = n.textStyle!;
      if (this.cornered.has(id)) {
        placeLocalBox(this, id, { x: 0, y: 0, width: n.textResize === 'auto-width' || vertical ? size.width : n.width, height: vertical && n.textResize !== 'auto-width' ? n.height : size.height });
        continue;
      }
      if (vertical) {
        // Columns are added on the side they run to; the first one stays where it is.
        const height = n.textResize === 'auto-width' ? size.height : n.height;
        const pull = { left: 0, center: 0.5, right: 1 }[n.textStyle!.align];
        placeLocalBox(this, id, { x: vertical === 'rl' ? n.width - size.width : 0, y: (n.height - height) * pull, width: size.width, height });
        continue;
      }
      const width = n.textResize === 'auto-width' ? size.width : n.width;
      // Text grows away from the side it is aligned to.
      const pull = { left: 0, center: 0.5, right: 1 }[n.textStyle!.align];
      placeLocalBox(this, id, { x: (n.width - width) * pull, y: 0, width, height: size.height });
    }
  }

  /** A box with a fixed size gets higher when a change of type would cut words off. Making it smaller by hand still does. */
  private growFixed(n: DesignNode): void {
    const old = this.base.nodes[n.id];
    if (!old?.textStyle || old.textResize !== 'fixed' || (old.textStyle === n.textStyle && old.runs === n.runs) || n.sizeY === 'fill' || n.textStyle!.vertical || n.textPath || old.height !== n.height) return;
    const had = this.measure!(old)?.height ?? 0;
    const needs = this.measure!(n)?.height ?? 0;
    if (needs > n.height + 0.5 && needs > had + 0.5) placeLocalBox(this, n.id, { x: 0, y: 0, width: n.width, height: Math.ceil(needs) });
  }

  /** Text on a path is wherever its path is, also after only the path moved. */
  private fitTextPaths(): void {
    if (!this.touched.size) return;
    for (const id in this.nodes) {
      const n = this.nodes[id];
      if (!isOnPath(n) || !n.textStyle || (n.textPath!.curve && !this.touched.has(id))) continue;
      const text = (n.text ?? '').replace(/\r?\n/g, ' ');
      // Its own name, so measuring doesn't replace the paragraph kept for the layer itself.
      const size = this.measure?.({ ...n, id: `${id}:line`, text, textResize: 'auto-width', textStyle: plainStyle(n.textStyle) });
      if (n.textPath!.curve && !n.textPath!.targetId) { this.fitCurve(id, size?.width ?? text.length * n.textStyle.fontSize * 0.55); continue; }
      const box = textPathBox(this.nodes, n, size?.width ?? text.length * n.textStyle.fontSize * 0.55);
      if (!box) continue;
      const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
      if (near(box.x, n.x) && near(box.y, n.y) && near(box.width, n.width) && near(box.height, n.height) && !n.rotation) continue;
      this.patch(id, { ...box, rotation: 0 });
    }
  }

  /** Bent text keeps its middle where it is while it gets longer or rounder. */
  private fitCurve(id: string, length: number): void {
    if (Math.abs((this.nodes[id].textPath!.length ?? 0) - length) > 0.05) this.patch(id, { textPath: { ...this.nodes[id].textPath!, length } });
    const n = this.nodes[id];
    const box = textPathBox(this.nodes, n, length);
    if (!box || (Math.abs(box.width - n.width) < 0.05 && Math.abs(box.height - n.height) < 0.05)) return;
    placeLocalBox(this, id, { x: (n.width - box.width) / 2, y: (n.height - box.height) / 2, width: box.width, height: box.height });
  }

  /** Groups and auto layouts above anything that changed, innermost first. */
  private fitContainers(): void {
    const boxes = new Map<string, number>();
    for (const id of this.touched) {
      const chain = [id, ...ancestorsOf(this.nodes, id)];
      chain.forEach((g, i) => {
        if (this.nodes[g] && (this.nodes[g].type === 'group' || this.nodes[g].layout || hugs(this.nodes[g]))) boxes.set(g, chain.length - i);
      });
    }
    for (const [id] of [...boxes].sort((a, b) => b[1] - a[1])) {
      if (this.nodes[id]?.type === 'frame') arrangeFrame(this, id);
      else this.fitGroup(id);
    }
  }

  /** Groups have no size of their own: they always wrap their children, and vanish when empty. */
  private fitGroup(id: string): void {
    const group = this.nodes[id];
    if (!group) return;
    const kids = this.children(id);
    if (!kids.length) {
      const parent = group.parentId;
      this.remove(id);
      if (this.nodes[parent]?.type === 'group') this.fitGroup(parent);
      return;
    }
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const k of kids) {
      const r = transformRect(localMatrix(k), { x: 0, y: 0, width: k.width, height: k.height });
      x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y);
      x2 = Math.max(x2, r.x + r.width); y2 = Math.max(y2, r.y + r.height);
    }
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
    if (near(x1, 0) && near(y1, 0) && near(x2 - x1, group.width) && near(y2 - y1, group.height)) return;
    placeLocalBox(this, id, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
    for (const k of kids) this.patch(k.id, { x: k.x - x1, y: k.y - y1 });
  }
}

/**
 * Gives a node a new box, described in its own current space ({0,0,width,height} changes nothing).
 * Keeps the untouched edges still on screen, also when the node is rotated.
 */
export function placeLocalBox(edit: Edit, id: string, box: Rect): void {
  const n = edit.nodes[id];
  const m = localMatrix(n);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const center: Point = { x: m[0] * cx + m[2] * cy + m[4], y: m[1] * cx + m[3] * cy + m[5] };
  const tidy = (v: number) => Math.round(v * 1e6) / 1e6 || 0;
  edit.patch(id, {
    x: tidy(center.x - box.width / 2), y: tidy(center.y - box.height / 2), width: tidy(box.width), height: tidy(box.height),
  });
}
