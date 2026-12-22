import { ancestorsOf, childrenOf, createNode, hasChildren, newId, pageOf, topLevel, worldBounds, worldMatrix, type Edit, type Nodes } from './document.ts';
import { applyTo, invert } from './geometry.ts';
import { frameAt } from './hit.ts';
import { stretch } from './layout.ts';
import type { DesignNode, Point } from './types.ts';

/*
 * A component is a frame marked `component`. An instance is a real copy of its layers: every
 * layer in it names the layer it came from (`source`) and which of its settings were changed
 * by hand (`overrides`). Everything else follows the component after each edit.
 *
 * Slots: a frame inside a component marked `slot: true` lets instances replace its children
 * freely (dropping any layers or nested instances inside) while the slot frame itself and
 * the rest of the instance stay linked to the main component.
 */

/** What may differ inside an instance. Position and structure always follow the component. */
const LOOKS = [
  'text', 'runs', 'textStyle', 'textStyleId', 'textPath', 'fills', 'strokes', 'strokeWidth', 'strokeSides', 'strokeAlign', 'strokeDash', 'effects', 'radius', 'opacity', 'blendMode', 'visible', 'vector', 'tokenRefs', 'interactions',
  'skewX', 'skewY', 'warp', 'mask', 'maskMode', 'maskInvert', 'maskOff', 'clipBelow', 'placeholder', 'repeat',
] as const satisfies readonly (keyof DesignNode)[];
/** The instance itself can also be sized. */
const SIZE = ['width', 'height', 'sizeX', 'sizeY', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'mode'] as const satisfies readonly (keyof DesignNode)[];
/** Belongs to the instance itself, wherever it stands. */
const OWN = new Set<keyof DesignNode>([
  'id', 'parentId', 'order', 'x', 'y', 'rotation', 'name', 'constraints', 'locked', 'absolute', 'component', 'componentProps', 'variant', 'instanceOf', 'source', 'overrides', 'slotOverridden',
]);

/**
 * The outermost instance that structurally owns `id`, stopping at slot boundaries:
 * - A slot frame itself belongs to its enclosing instance.
 * - Any layer placed INSIDE an instance's slot is independent of that outer instance.
 */
export function instanceRoot(nodes: Nodes, id: string): string | null {
  let found: string | null = null;
  const chain = [id, ...ancestorsOf(nodes, id)];
  for (let i = 0; i < chain.length; i++) {
    const cur = nodes[chain[i]];
    if (!cur) continue;
    if (cur.instanceOf) found = cur.id;
    if (i > 0 && cur.slot && ancestorsOf(nodes, cur.id).some((a) => nodes[a]?.instanceOf)) break;
  }
  return found;
}

/** True for layers structurally locked inside an instance (not the instance itself, and not content inside a slot). */
export const isInsideInstance = (nodes: Nodes, id: string): boolean => {
  const root = instanceRoot(nodes, id);
  return root !== null && root !== id;
};

/** True when `id` is a slot frame belonging to an instance. */
export const isInstanceSlot = (nodes: Nodes, id: string): boolean => {
  const n = nodes[id];
  return Boolean(n?.slot && n.type === 'frame' && instanceRoot(nodes, id) !== null && !n.instanceOf);
};

/** The nearest enclosing instance slot strictly above `id`, if `id` is free content inside that slot. */
export function instanceSlotAbove(nodes: Nodes, id: string): string | null {
  for (const a of ancestorsOf(nodes, id)) {
    const n = nodes[a];
    if (!n) continue;
    if (n.instanceOf) return null;
    if (n.slot && ancestorsOf(nodes, a).some((p) => nodes[p]?.instanceOf)) return a;
  }
  return null;
}

/** True if layers can be dropped, pasted, or inserted into `parentId` (pages, normal frames, component frames, instance slots, and frames inside slots). */
export function canAcceptChildren(nodes: Nodes, parentId: string): boolean {
  const parent = nodes[parentId];
  if (!parent) return true; // page
  if (parent.instanceOf) return false;
  if (isInstanceSlot(nodes, parentId)) return true;
  return !instanceRoot(nodes, parentId);
}

/** True when `id` is a frame inside a main component that can be marked/unmarked as a slot. */
export function canMarkSlot(nodes: Nodes, id: string): boolean {
  const n = nodes[id];
  if (!n || n.type !== 'frame' || n.component || n.variantSet || n.instanceOf) return false;
  if (ancestorsOf(nodes, id).some((a) => nodes[a]?.instanceOf)) return false;
  return Boolean(componentAbove(nodes, id));
}

/** Lists all slot frames directly owned by `instanceId` (not recursing into custom nested instances inside slots). */
export function slotsInInstance(nodes: Nodes, instanceId: string): DesignNode[] {
  const out: DesignNode[] = [];
  const walk = (parentId: string) => {
    for (const k of childrenOf(nodes, parentId)) {
      if (k.slot && k.type === 'frame') {
        out.push(k);
        continue;
      }
      if (hasChildren(k) && !k.instanceOf) walk(k.id);
    }
  };
  if (nodes[instanceId]?.instanceOf) walk(instanceId);
  return out;
}

/** Marks a slot frame inside an instance as customized so main-component edits preserve its children. */
export function claimSlot(edit: Edit, slotId: string, replaceDefault = false, keepIds?: Set<string>): void {
  const slot = edit.nodes[slotId];
  if (!slot || !isInstanceSlot(edit.nodes, slotId)) return;
  if (slot.slotOverridden) return;
  if (replaceDefault) {
    for (const child of edit.children(slotId)) {
      if (!keepIds?.has(child.id)) edit.remove(child.id);
    }
  } else {
    // Detach default children from main's `source` links (leaving nested independent instances intact)
    const detachDefault = (parentId: string) => {
      for (const k of edit.children(parentId)) {
        if (k.instanceOf) continue;
        if (k.source || k.overrides) edit.patch(k.id, { source: undefined, overrides: undefined });
        if (hasChildren(k)) detachDefault(k.id);
      }
    };
    detachDefault(slotId);
  }
  edit.patch(slotId, { slotOverridden: true });
}

/** Toggles whether a frame inside a main component is a replaceable slot. */
export function toggleSlot(edit: Edit, id: string): boolean {
  if (!canMarkSlot(edit.nodes, id)) return false;
  const n = edit.nodes[id];
  edit.patch(id, { slot: n.slot ? undefined : true });
  return true;
}

/** Resets a customized slot in an instance back to the main component's default slot content. */
export function resetSlot(edit: Edit, slotId: string): boolean {
  const slot = edit.nodes[slotId];
  if (!slot || !isInstanceSlot(edit.nodes, slotId)) return false;
  for (const child of edit.children(slotId)) edit.remove(child.id);
  edit.patch(slotId, { slotOverridden: undefined });
  edit.touch(slotId);
  return true;
}

/** The component frame a layer is part of, if any. */
export const componentAbove = (nodes: Nodes, id: string): string | null =>
  [id, ...ancestorsOf(nodes, id)].find((a) => nodes[a]?.component) ?? null;

/** Notes which settings inside instances were just changed by hand (and claims fresh slots when edited). */
export function recordOverrides(edit: Edit, ids: Iterable<string>): void {
  const slotsToClaim = new Set<string>();
  for (const id of ids) {
    const n = edit.nodes[id];
    const before = edit.base.nodes[id];
    const slotId = n ? instanceSlotAbove(edit.nodes, id) : (before ? instanceSlotAbove(edit.base.nodes, id) : null);
    if (slotId && edit.nodes[slotId] && !edit.nodes[slotId].slotOverridden && !edit.base.nodes[slotId]?.slotOverridden) {
      slotsToClaim.add(slotId);
    }
    if (!n || !before || !(n.source || n.instanceOf)) continue;
    const root = instanceRoot(edit.nodes, id);
    if (!root) continue;
    const keys = root === id ? [...LOOKS, ...SIZE] : LOOKS;
    const changed = keys.filter((k) => !Object.is(n[k], before[k]) && !n.overrides?.includes(k));
    if (changed.length) edit.patch(id, { overrides: [...(n.overrides ?? []), ...changed] });
  }
  for (const slotId of slotsToClaim) claimSlot(edit, slotId, false);
}

/** Brings one instance in line with its component, keeping hand overrides and custom slot contents intact. */
function follow(edit: Edit, rootId: string): void {
  const root = edit.nodes[rootId];
  const main = edit.nodes[root.instanceOf!];
  if (!main) return; // The component was deleted: the copy simply stays as it is.
  // Collect only structural descendants belonging to THIS instance (never steal layers inside overridden slots)
  const ownDescendants = (parentId: string): DesignNode[] => {
    const out: DesignNode[] = [];
    for (const k of edit.children(parentId)) {
      out.push(k);
      if (k.slot && k.slotOverridden) continue;
      if (hasChildren(k)) out.push(...ownDescendants(k.id));
    }
    return out;
  };
  const copies = new Map(ownDescendants(rootId).filter((n) => n.source).map((n) => [n.source!, n]));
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
  const keepTree = (parentId: string) => {
    for (const d of edit.descendants(parentId)) kept.add(d.id);
  };
  const walk = (mainParent: string, copyParent: string) => {
    for (const from of edit.children(mainParent)) {
      const old = copies.get(from.id);
      let id = old?.id;
      if (old) {
        take(old, from, (k) => k === 'id' || k === 'parentId' || k === 'source' || k === 'overrides' || k === 'component' || k === 'slotOverridden');
        if (!from.slot && old.slotOverridden) edit.patch(old.id, { slotOverridden: undefined });
        edit.patch(old.id, { parentId: copyParent });
      } else {
        const { overrides: _o, component: _c, slotOverridden: _so, ...rest } = from;
        id = edit.insert({ ...rest, id: newId(), parentId: copyParent, source: from.id }).id;
      }
      kept.add(id!);
      const cur = edit.nodes[id!];
      if (from.slot && cur?.slotOverridden) {
        // Preserve custom slot content untouched!
        keepTree(id!);
      } else if (hasChildren(from)) {
        walk(from.id, id!);
      }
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
  const anyInstanceAbove = ancestorsOf(edit.nodes, id).some((a) => edit.nodes[a]?.instanceOf);
  if (n.type === 'frame' && !n.instanceOf && !anyInstanceAbove && !componentAbove(edit.nodes, id)) {
    edit.patch(id, { component: true, slot: undefined, slotOverridden: undefined });
  }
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
        edit.patch(k.id, {
          source: undefined,
          overrides: k.instanceOf ? k.overrides : undefined,
          slot: undefined,
          slotOverridden: undefined,
        });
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
    const slots = slotsInInstance(edit.nodes, id);
    for (const s of slots) {
      if (s.slotOverridden) resetSlot(edit, s.id);
    }
    for (const n of [edit.nodes[id], ...edit.descendants(id)]) {
      if (n?.overrides && instanceRoot(edit.nodes, n.id) === instanceRoot(edit.nodes, id)) {
        edit.patch(n.id, { overrides: undefined });
      }
    }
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
      if (n.slot && n.slotOverridden) continue;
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

/** True if placing an instance of `mainId` inside `parentId` would put a component inside itself (directly or transitively). */
export function wouldCreateComponentCycle(nodes: Nodes, mainId: string, parentId: string): boolean {
  const home = [parentId, ...ancestorsOf(nodes, parentId)].filter((a) => nodes[a]?.component);
  if (!home.length) return false;
  const seen = new Set<string>();
  const childrenMap = new Map<string, DesignNode[]>();
  for (const n of Object.values(nodes)) {
    const arr = childrenMap.get(n.parentId);
    if (arr) arr.push(n);
    else childrenMap.set(n.parentId, [n]);
  }
  const reaches = (compId: string): boolean => {
    if (home.includes(compId)) return true;
    if (seen.has(compId) || !nodes[compId]) return false;
    seen.add(compId);
    const stack = [...(childrenMap.get(compId) ?? [])];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur.instanceOf && reaches(cur.instanceOf)) return true;
      const kids = childrenMap.get(cur.id);
      if (kids) stack.push(...kids);
    }
    return false;
  };
  return reaches(mainId);
}

/**
 * Resolves the safe parent and position when inserting a component instance from the Components list or Assets panel.
 * - Inserts into a selected instance slot when safe (no cycle).
 * - Never inserts into a main component (or its own slot) just because it is selected or centered on screen.
 */
export function resolveInstanceInsertTarget(
  nodes: Nodes,
  pageId: string,
  mainId: string,
  center: Point,
  selection: string[] = [],
): { parentId: string; x: number; y: number } {
  const main = nodes[mainId];
  if (!main) return { parentId: pageId, x: Math.round(center.x), y: Math.round(center.y) };

  const selSlot = selection.length === 1 && isInstanceSlot(nodes, selection[0]) ? selection[0] : null;
  if (selSlot && !wouldCreateComponentCycle(nodes, mainId, selSlot)) {
    const slotNode = nodes[selSlot];
    return {
      parentId: selSlot,
      x: Math.max(0, Math.round((slotNode.width - main.width) / 2)),
      y: Math.max(0, Math.round((slotNode.height - main.height) / 2)),
    };
  }

  const hit = frameAt(nodes, pageId, center);
  const hitInMain = Boolean(nodes[hit]?.component || componentAbove(nodes, hit));
  const unsafe = hitInMain || wouldCreateComponentCycle(nodes, mainId, hit);
  const parentId = unsafe ? pageId : hit;

  if (parentId === pageId) {
    const selInSelf = selection.some((id) => id === mainId || ancestorsOf(nodes, id).includes(mainId));
    const hitInSelf = hit === mainId || ancestorsOf(nodes, hit).includes(mainId);
    if ((selInSelf || hitInSelf) && pageOf(nodes, mainId) === pageId) {
      const b = worldBounds(nodes, mainId);
      return { parentId: pageId, x: Math.round(b.x + b.width + 40), y: Math.round(b.y) };
    }
    return { parentId: pageId, x: Math.round(center.x - main.width / 2), y: Math.round(center.y - main.height / 2) };
  }

  const p = applyTo(invert(worldMatrix(nodes, parentId)), center);
  return {
    parentId,
    x: Math.max(0, Math.round(p.x - main.width / 2)),
    y: Math.max(0, Math.round(p.y - main.height / 2)),
  };
}

/** Adds an instance of a component on top of `parentId`, with its top-left corner at x, y. Refuses self-reference cycles. */
export function addInstance(edit: Edit, mainId: string, parentId: string, x: number, y: number): string {
  const main = edit.nodes[mainId];
  if (!main || wouldCreateComponentCycle(edit.nodes, mainId, parentId)) return '';
  if (isInstanceSlot(edit.nodes, parentId) && !edit.nodes[parentId].slotOverridden) {
    claimSlot(edit, parentId, true);
  }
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
      for (const o of inside) edit.patch(ids.get(o.id)!, { source: o.id, overrides: undefined, slotOverridden: undefined });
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
