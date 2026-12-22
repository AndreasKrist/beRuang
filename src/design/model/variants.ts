import { instanceRoot } from './components.ts';
import { childrenOf, createNode, newId, solid, topLevel, worldBounds, type Edit, type Nodes } from './document.ts';
import { reparent } from './commands.ts';
import { orderBetween } from './order.ts';
import type { DesignNode } from './types.ts';

/*
 * Variants are components that stand together in a frame marked `variantSet`. Each one says
 * which version it is, like { Size: 'Large', State: 'Hover' }.
 */

export const setOf = (nodes: Nodes, componentId: string): string | null => {
  const n = nodes[componentId];
  return n?.component && nodes[n.parentId]?.variantSet ? n.parentId : null;
};

/** Every property of a set with the values in use, in the order they appear. */
export function propertiesOf(nodes: Nodes, setId: string): { name: string; values: string[] }[] {
  const out = new Map<string, string[]>();
  for (const v of childrenOf(nodes, setId)) {
    for (const [name, value] of Object.entries(v.variant ?? {})) {
      const values = out.get(name) ?? [];
      if (!values.includes(value)) values.push(value);
      out.set(name, values);
    }
  }
  return [...out].map(([name, values]) => ({ name, values }));
}

/** The variant with this value that otherwise stays closest to the current one. */
export function findVariant(nodes: Nodes, current: string, name: string, value: string): string | null {
  const set = setOf(nodes, current);
  if (!set) return null;
  const now = nodes[current].variant ?? {};
  const score = (n: DesignNode) => Object.entries(now).filter(([k, v]) => k !== name && n.variant?.[k] === v).length;
  const fits = childrenOf(nodes, set).filter((n) => n.component && n.variant?.[name] === value);
  return fits.sort((a, b) => score(b) - score(a))[0]?.id ?? null;
}

/** Where each layer sits in a component, by name, so a layer can be found again in another version. */
function places(edit: Edit, mainId: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (parent: string, path: string) => {
    const seen = new Map<string, number>();
    for (const n of edit.children(parent)) {
      const nth = seen.get(n.name) ?? 0;
      seen.set(n.name, nth + 1);
      const at = `${path}/${n.name}#${nth}`;
      out.set(at, n.id);
      walk(n.id, at);
    }
  };
  walk(mainId, '');
  return out;
}

/** Points an instance at another component. Changes made by hand carry over to layers with the same name. */
export function swapInstance(edit: Edit, instanceId: string, mainId: string): void {
  const instance = edit.nodes[instanceId];
  const old = instance?.instanceOf;
  if (!old || old === mainId || !edit.nodes[mainId]?.component || instanceRoot(edit.nodes, instanceId) !== instanceId) return;
  const now = places(edit, mainId);
  const moved = new Map([...places(edit, old)].map(([path, id]) => [id, now.get(path)]));
  const remap = (parentId: string) => {
    for (const n of edit.children(parentId)) {
      if (n.source) edit.patch(n.id, { source: moved.get(n.source) ?? `gone:${n.source}` });
      // Never touch custom layers or nested instances inside an overridden slot.
      if (n.slot && n.slotOverridden) continue;
      if (edit.children(n.id).length) remap(n.id);
    }
  };
  remap(instanceId);
  // The look of the old version shouldn't stick; a size set by hand should.
  const name = instance.name === edit.nodes[old].name ? edit.nodes[mainId].name : instance.name;
  edit.patch(instanceId, { instanceOf: mainId, name });
}

/** Puts components together as versions of one thing. Returns the set. */
export function combineVariants(edit: Edit, ids: string[], property: string): string | null {
  const items = topLevel(edit.nodes, ids).filter((id) => edit.nodes[id].component && !setOf(edit.nodes, id));
  if (!items.length) return null;
  const first = edit.nodes[items[0]];
  const boxes = items.map((id) => worldBounds(edit.nodes, id));
  const set = edit.insert(createNode('frame', {
    parentId: first.parentId, order: edit.topOrder(first.parentId), name: first.name, clip: false, variantSet: true,
    x: Math.min(...boxes.map((b) => b.x)) - 20, y: Math.min(...boxes.map((b) => b.y)) - 20,
    fills: [], strokes: [solid('#0B8A5A')], strokeDash: 6, radius: [8, 8, 8, 8],
    layout: { direction: 'column', gap: 20, padding: [20, 20, 20, 20], justify: 'start', align: 'start', wrap: false }, sizeX: 'hug', sizeY: 'hug',
  }));
  const used = new Set<string>();
  items.forEach((id) => {
    const base = edit.nodes[id].name;
    let value = base;
    for (let n = 2; used.has(value); n++) value = `${base} ${n}`;
    used.add(value);
    edit.patch(id, { variant: { [property]: value } });
  });
  reparent(edit, items, set.id);
  return set.id;
}

/** Adds a version that starts as a copy of `id`, making a set of it first if needed. */
export function addVariant(edit: Edit, id: string, property: string): string | null {
  if (!edit.nodes[id]?.component) return null;
  const setId = setOf(edit.nodes, id) ?? combineVariants(edit, [id], property);
  if (!setId) return null;
  const from = edit.nodes[id];
  const siblings = edit.children(setId);
  const at = siblings.findIndex((s) => s.id === id);
  const names = Object.keys(from.variant ?? {});
  const key = names.at(-1) ?? property;
  const taken = new Set(siblings.map((s) => s.variant?.[key]));
  let n = siblings.length + 1;
  while (taken.has(`${key} ${n}`)) n++;
  const root = newId();
  const ids = new Map([[id, root]]);
  // A plain copy, not an instance: versions are free to differ.
  edit.insert({ ...from, id: root, order: orderBetween(from.order, siblings[at + 1]?.order ?? null), variant: { ...from.variant, [key]: `${key} ${n}` } });
  for (const d of edit.descendants(id)) {
    ids.set(d.id, newId());
    edit.insert({ ...d, id: ids.get(d.id)!, parentId: ids.get(d.parentId)! });
  }
  return root;
}

export const setVariantValue = (edit: Edit, id: string, name: string, value: string): void =>
  edit.patch(id, { variant: { ...edit.nodes[id].variant, [name]: value } });

export function addProperty(edit: Edit, setId: string, name: string, value: string): void {
  for (const v of edit.children(setId)) if (!v.variant || !(name in v.variant)) edit.patch(v.id, { variant: { ...v.variant, [name]: value } });
}

export function renameProperty(edit: Edit, setId: string, from: string, to: string): void {
  for (const v of edit.children(setId)) {
    if (!v.variant || !(from in v.variant) || to in v.variant) continue;
    edit.patch(v.id, { variant: Object.fromEntries(Object.entries(v.variant).map(([k, value]) => [k === from ? to : k, value])) });
  }
}

export function removeProperty(edit: Edit, setId: string, name: string): void {
  const kids = edit.children(setId);
  if (kids.some((v) => Object.keys(v.variant ?? {}).length < 2)) return;
  for (const v of kids) {
    const { [name]: _gone, ...rest } = v.variant ?? {};
    edit.patch(v.id, { variant: rest });
  }
}
