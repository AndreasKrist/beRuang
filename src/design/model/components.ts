import { ancestorsOf, createNode, hasChildren, newId, topLevel, type Edit, type Nodes } from './document.ts';
import { stretch } from './layout.ts';
import type { DesignNode } from './types.ts';

/*
 * A component is a frame marked `component`. An instance is a real copy of its layers: every
 * layer in it names the layer it came from (`source`) and which of its settings were changed
 * by hand (`overrides`). Everything else follows the component after each edit. Because the
 * copies are ordinary layers, drawing, clicking and exporting work without knowing any of this.
 */

/** What may differ inside an instance. Position and structure always follow the component. */
const LOOKS = [
  'text', 'runs', 'textStyle', 'textStyleId', 'fills', 'strokes', 'strokeWidth', 'strokeAlign', 'strokeDash', 'effects', 'radius', 'opacity', 'blendMode', 'visible', 'vector', 'tokenRefs', 'interactions',
] as const satisfies readonly (keyof DesignNode)[];
/** The instance itself can also be sized. */
const SIZE = ['width', 'height', 'sizeX', 'sizeY', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'mode'] as const satisfies readonly (keyof DesignNode)[];
/** Belongs to the instance itself, wherever it stands. */
const OWN = new Set<keyof DesignNode>([
  'id', 'parentId', 'order', 'x', 'y', 'rotation', 'name', 'constraints', 'locked', 'absolute', 'component', 'componentProps', 'variant', 'instanceOf', 'source', 'overrides',
]);

/** The outermost instance a layer is part of, if any. Instances inside instances follow the outer one. */
export function instanceRoot(nodes: Nodes, id: string): string | null {
  return [id, ...ancestorsOf(nodes, id)].filter((a) => nodes[a]?.instanceOf).at(-1) ?? null;
}

/** True for layers inside an instance, not for the instance itself. */
export const isInsideInstance = (nodes: Nodes, id: string): boolean => {
  const root = instanceRoot(nodes, id);
  return root !== null && root !== id;
};

/** The component frame a layer is part of, if any. */
export const componentAbove = (nodes: Nodes, id: string): string | null =>
  [id, ...ancestorsOf(nodes, id)].find((a) => nodes[a]?.component) ?? null;

/** Notes which settings inside instances were just changed by hand. */
export function recordOverrides(edit: Edit, ids: Iterable<string>): void {
  for (const id of ids) {
    const n = edit.nodes[id];
    const before = edit.base.nodes[id];
    if (!n || !before || !(n.source || n.instanceOf)) continue;
    const root = instanceRoot(edit.nodes, id);
    if (!root) continue;
    const keys = root === id ? [...LOOKS, ...SIZE] : LOOKS;
    const changed = keys.filter((k) => !Object.is(n[k], before[k]) && !n.overrides?.includes(k));
    if (changed.length) edit.patch(id, { overrides: [...(n.overrides ?? []), ...changed] });
  }
}

/** Brings one instance in line with its component, keeping what was changed by hand. */
function follow(edit: Edit, rootId: string): void {
  const root = edit.nodes[rootId];
  const main = edit.nodes[root.instanceOf!];
  if (!main) return; // The component was deleted: the copy simply stays as it is.
  const copies = new Map(edit.descendants(rootId).filter((n) => n.source).map((n) => [n.source!, n]));
  const take = (copy: DesignNode, from: DesignNode, skip: (key: keyof DesignNode) => boolean) => {
    const change: Partial<Record<keyof DesignNode, unknown>> = {};
    const keys = new Set([...Object.keys(from), ...Object.keys(copy)] as (keyof DesignNode)[]);
    for (const key of keys) if (!skip(key) && !copy.overrides?.includes(key)) change[key] = from[key];
    edit.patch(copy.id, change as Partial<DesignNode>);
  };
  const width = root.overrides?.includes('width') ? root.width : main.width;
  const height = root.overrides?.includes('height') ? root.height : main.height;
  take(root, main, (k) => OWN.has(k) || k === 'width' || k === 'height');
  edit.patch(rootId, { width: main.width, height: main.height });

  const kept = new Set<string>([rootId]);
  const walk = (mainParent: string, copyParent: string) => {
    for (const from of edit.children(mainParent)) {
      const old = copies.get(from.id);
      let id = old?.id;
      if (old) {
        take(old, from, (k) => k === 'id' || k === 'parentId' || k === 'source' || k === 'overrides' || k === 'component');
        edit.patch(old.id, { parentId: copyParent });
      } else {
        const { overrides: _o, component: _c, ...rest } = from;
        id = edit.insert({ ...rest, id: newId(), parentId: copyParent, source: from.id }).id;
      }
      kept.add(id!);
      if (hasChildren(from)) walk(from.id, id!);
    }
  };
  walk(main.id, rootId);
  for (const n of edit.descendants(rootId)) if (!kept.has(n.id) && edit.nodes[n.id]) edit.remove(n.id);
  if (width !== main.width || height !== main.height) {
    // Sizing the copy from the component's size lets constraints place the content.
    const { x, y } = root;
    stretch(edit, rootId, { x: 0, y: 0, width, height });
    edit.patch(rootId, { x, y });
  }
}

/** Updates every instance affected by changes to `ids`. Returns whether there was anything to do. */
export function followComponents(edit: Edit, ids: Iterable<string>): boolean {
  const mains = new Set<string>();
  const roots = new Set<string>();
  for (const id of ids) {
    for (const a of [id, ...ancestorsOf(edit.nodes, id)]) if (edit.nodes[a]?.component) mains.add(a);
    const root = instanceRoot(edit.nodes, id);
    if (root) roots.add(root);
  }
  if (mains.size) {
    for (const n of Object.values(edit.nodes)) {
      if (n.instanceOf && mains.has(n.instanceOf) && instanceRoot(edit.nodes, n.id) === n.id) roots.add(n.id);
    }
  }
  for (const id of roots) {
    const n = edit.nodes[id];
    if (!n?.instanceOf) continue;
    // A component can't contain itself; the copy becomes plain layers instead.
    if (containsSelf(edit, id)) detach(edit, [id]);
    else follow(edit, id);
  }
  return roots.size > 0;
}

/** Whether following this instance would lead back to the component it stands in. */
function containsSelf(edit: Edit, id: string): boolean {
  const home = ancestorsOf(edit.nodes, id).filter((a) => edit.nodes[a]?.component);
  if (!home.length) return false;
  const seen = new Set<string>();
  const reaches = (mainId: string): boolean => {
    if (home.includes(mainId)) return true;
    if (seen.has(mainId) || !edit.nodes[mainId]) return false;
    seen.add(mainId);
    return edit.descendants(mainId).some((n) => !!n.instanceOf && reaches(n.instanceOf));
  };
  return reaches(edit.nodes[id].instanceOf!);
}

// ---------------------------------------------------------------- what people do with them

/** Marks frames as components. Groups and loose layers are put in a frame first (`frameFor`). */
export function makeComponent(edit: Edit, id: string): void {
  const n = edit.nodes[id];
  if (n.type === 'frame' && !instanceRoot(edit.nodes, id) && !componentAbove(edit.nodes, id)) edit.patch(id, { component: true });
}

/** Turns instances into ordinary layers. Instances nested inside them stay instances. */
export function detach(edit: Edit, ids: string[]): void {
  for (const id of ids) {
    const root = edit.nodes[id];
    if (!root?.instanceOf) continue;
    edit.patch(id, { instanceOf: undefined, source: undefined, overrides: undefined });
    const free = (parent: string) => {
      for (const k of edit.children(parent)) {
        // Below a nested instance, `source` has to point at that component's own layers again.
        const from = k.source ? edit.nodes[k.source] : undefined;
        edit.patch(k.id, { source: undefined, overrides: k.instanceOf ? k.overrides : undefined });
        if (k.instanceOf) relink(edit, k.id, from);
        else if (hasChildren(k)) free(k.id);
      }
    };
    free(id);
  }
}

function relink(edit: Edit, parent: string, from: DesignNode | undefined): void {
  for (const k of edit.children(parent)) {
    const origin = k.source ? edit.nodes[k.source] : undefined;
    edit.patch(k.id, { source: origin?.source ?? (from ? origin?.source : k.source) });
    if (hasChildren(k)) relink(edit, k.id, origin);
  }
}

export function resetOverrides(edit: Edit, ids: string[]): void {
  for (const id of ids) {
    for (const n of [edit.nodes[id], ...edit.descendants(id)]) if (n?.overrides) edit.patch(n.id, { overrides: undefined });
  }
}

/** Resets specific overridden properties on one node inside an instance back to its component values. */
export function resetNodeOverride(edit: Edit, id: string, keys: (keyof DesignNode)[]): void {
  const n = edit.nodes[id];
  if (!n?.overrides?.length) return;
  const drop = new Set(keys);
  const next = n.overrides.filter((k) => !drop.has(k));
  if (next.length === n.overrides.length) return;
  edit.patch(id, { overrides: next.length ? next : undefined });
}

/** Exposes a child layer of a main component as an editable Text or Boolean (visibility) property. */
export function addComponentProp(
  edit: Edit,
  mainId: string,
  name: string,
  kind: 'text' | 'boolean',
  targetNodeId: string,
): string {
  const main = edit.nodes[mainId];
  if (!main?.component || !edit.nodes[targetNodeId]) return '';
  const existing = main.componentProps ?? [];
  if (existing.some((p) => p.kind === kind && p.targetNodeId === targetNodeId)) return '';
  const id = newId();
  edit.patch(mainId, {
    componentProps: [...existing, { id, name: name.trim().slice(0, 40) || (kind === 'text' ? 'Label' : 'Show'), kind, targetNodeId }],
  });
  return id;
}

export function removeComponentProp(edit: Edit, mainId: string, propId: string): void {
  const main = edit.nodes[mainId];
  if (!main?.componentProps) return;
  const next = main.componentProps.filter((p) => p.id !== propId);
  edit.patch(mainId, { componentProps: next.length ? next : undefined });
}

/** Finds the descendant inside `instanceId` corresponding to a component prop's `targetNodeId`. */
export function instanceTargetForProp(nodes: Nodes, instanceId: string, targetNodeId: string): DesignNode | null {
  const inst = nodes[instanceId];
  if (!inst?.instanceOf) return null;
  if (inst.instanceOf === targetNodeId) return inst;
  const walk = (id: string): DesignNode | null => {
    for (const n of Object.values(nodes)) {
      if (n.parentId !== id) continue;
      if (n.source === targetNodeId) return n;
      if (hasChildren(n)) {
        const hit = walk(n.id);
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(instanceId);
}

/** Applies a Text or Boolean component property value to an instance's bound child layer. */
export function setInstanceProp(edit: Edit, instanceId: string, propId: string, value: string | boolean): void {
  const inst = edit.nodes[instanceId];
  if (!inst?.instanceOf) return;
  const main = edit.nodes[inst.instanceOf];
  const def = main?.componentProps?.find((p) => p.id === propId);
  if (!def) return;
  const target = instanceTargetForProp(edit.nodes, instanceId, def.targetNodeId);
  if (!target) return;
  if (def.kind === 'text' && typeof value === 'string' && target.type === 'text') {
    edit.patch(target.id, { text: value });
  } else if (def.kind === 'boolean' && typeof value === 'boolean') {
    edit.patch(target.id, { visible: value });
  }
}

/** Adds an instance of a component on top of `parentId`, with its top-left corner at x, y. */
export function addInstance(edit: Edit, mainId: string, parentId: string, x: number, y: number): string {
  const main = edit.nodes[mainId];
  return edit.insert(createNode('frame', {
    parentId, order: edit.topOrder(parentId), name: main.name, x, y, width: main.width, height: main.height, instanceOf: mainId,
  })).id;
}

/**
 * Fixes links on copied layers. Copying a component gives an instance of it, as long as the
 * component is in this file; copies whose component isn't here become plain layers.
 */
export function linkCopies(edit: Edit, originals: DesignNode[], ids: Map<string, string>): void {
  const roots = new Set<string>();
  for (const n of originals) {
    const copy = edit.nodes[ids.get(n.id)!];
    if (!copy) continue;
    if (n.component && edit.nodes[n.id]?.component) {
      edit.patch(copy.id, { component: undefined, instanceOf: n.id });
      const inside = originals.filter((o) => o.id !== n.id && ancestorsIn(originals, o.id).includes(n.id));
      for (const o of inside) edit.patch(ids.get(o.id)!, { source: o.id, overrides: undefined });
    } else if (n.instanceOf && !edit.nodes[n.instanceOf]) roots.add(copy.id);
  }
  detach(edit, topLevel(edit.nodes, roots));
}

function ancestorsIn(list: DesignNode[], id: string): string[] {
  const byId = new Map(list.map((n) => [n.id, n]));
  const out: string[] = [];
  for (let n = byId.get(id); n && byId.has(n.parentId); n = byId.get(n.parentId)) out.push(n.parentId);
  return out;
}
