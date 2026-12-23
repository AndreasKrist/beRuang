import { Edit, pageOf, sortedPages, type Nodes, type TextMeasure } from './document.ts';
import { heal } from './patch.ts';
import { isOnPath } from './textPath.ts';
import type { DesignDocument, DesignNode } from './types.ts';

/*
 * Bringing a branch back into its design. Three versions are compared: what both started from (`base`), the design
 * now (`main`), and the branch. What only one side changed goes through by itself. A layer that both changed is a
 * conflict, and a person picks which one stays.
 */

type Entry = Record<string, unknown>;
type Table = Record<string, Entry>;
export type Side = 'main' | 'branch';
export type Kind = 'added' | 'removed' | 'changed';
export interface MergeItem {
  /** `nodes`, `pages`, or a group of styles like `styles.colors`. */
  group: string;
  id: string;
  /** What the branch did to it. */
  kind: Kind;
  /** Both sides changed it, in different ways. */
  conflict: boolean;
  /** What the design did to it, when both did something. */
  mainKind?: Kind;
}
export interface Comparison { items: MergeItem[]; conflicts: MergeItem[] }
export const itemKey = (i: Pick<MergeItem, 'group' | 'id'>): string => `${i.group}:${i.id}`;

const same = (a: unknown, b: unknown): boolean => Object.is(a, b) || (!!a && !!b && typeof a === 'object' && typeof b === 'object' && stable(a) === stable(b));
/** The same text for the same content, in whatever order its fields were written. */
const stable = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Entry).filter(([, y]) => y !== undefined).sort(([p], [q]) => (p < q ? -1 : 1))) : x)) ?? '';

/**
 * Fields that follow from something else: a group is as big as what is in it, and auto layout places its layers. They
 * change along with other layers, so they say nothing about what somebody did to this one.
 */
function follows(n: DesignNode, nodes: Nodes): Set<string> {
  const out = new Set<string>();
  const add = (...keys: string[]) => keys.forEach((k) => out.add(k));
  const parent = nodes[n.parentId];
  if (n.type === 'group') add('x', 'y', 'width', 'height');
  // What is in a group moves along when the group finds a new corner.
  if (parent?.type === 'group') add('x', 'y');
  if (parent?.layout && !n.absolute) { add('x', 'y'); if (n.sizeX === 'fill') add('width'); if (n.sizeY === 'fill') add('height'); }
  if (n.sizeX === 'hug') add('width');
  if (n.sizeY === 'hug') add('height');
  if (parent?.layout?.mode === 'grid') add('width');
  if (n.type === 'text') { if (n.textResize !== 'fixed') add('height'); if (n.textResize === 'auto-width') add('width', 'x', 'y'); if (isOnPath(n)) add('x', 'y', 'width', 'height', 'rotation', 'textPath'); }
  return out;
}
/** Layers in a group only seem to move while the group does. Where a layer in a group really is, on the page of its frame. */
function inGroups(n: DesignNode, nodes: Nodes): string {
  let [x, y] = [n.x, n.y];
  for (let p = nodes[n.parentId]; p?.type === 'group'; p = nodes[p.parentId]) { if (p.rotation) return `${n.x},${n.y}`; x += p.x; y += p.y; }
  return `${Math.round(x * 10)},${Math.round(y * 10)}`;
}

/** The fields somebody changed. Null when there is nothing to tell. */
function changed(was: Entry, is: Entry, before?: Nodes, after?: Nodes): string[] {
  const keys = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((k) => !same(was[k], is[k]));
  if (!before || !after || !keys.length) return keys;
  const [a, b] = [was as unknown as DesignNode, is as unknown as DesignNode];
  const skip = follows(b, after);
  const out = keys.filter((k) => !skip.has(k));
  // A group itself has no place, but one that was dragged moved everything in it.
  if (after[b.parentId]?.type === 'group' && b.type !== 'group' && (keys.includes('x') || keys.includes('y')) && inGroups(a, before) !== inGroups(b, after)) out.push('x', 'y');
  return out;
}

const tables = (doc: DesignDocument): Record<string, Table> => ({
  nodes: doc.nodes as unknown as Table, pages: doc.pages as unknown as Table,
  ...Object.fromEntries(Object.entries(doc.styles).map(([group, table]) => [`styles.${group}`, (table ?? {}) as unknown as Table])),
});

function kindOf(group: string, id: string, from: Record<string, Table>, to: Record<string, Table>): { kind: Kind; fields: string[] } | null {
  const [was, is] = [from[group]?.[id], to[group]?.[id]];
  if (was === is) return null;
  if (!was) return { kind: 'added', fields: [] };
  if (!is) return { kind: 'removed', fields: [] };
  const fields = group === 'nodes' ? changed(was, is, from.nodes as unknown as Nodes, to.nodes as unknown as Nodes) : changed(was, is);
  return fields.length ? { kind: 'changed', fields } : null;
}

/** Everything the branch did, and where the design did something to the same thing. */
export function compareDocs(base: DesignDocument, main: DesignDocument, branch: DesignDocument): Comparison {
  const [b, m, r] = [base, main, branch].map(tables);
  const items: MergeItem[] = [];
  for (const group of new Set([...Object.keys(b), ...Object.keys(r)])) {
    for (const id of new Set([...Object.keys(b[group] ?? {}), ...Object.keys(r[group] ?? {})])) {
      const mine = kindOf(group, id, b, r);
      if (!mine) continue;
      const theirs = kindOf(group, id, b, m);
      // Both ended up with the same: nothing to ask.
      const [now, want] = [m[group]?.[id], r[group]?.[id]];
      if (theirs && (!now && !want || now && want && !(group === 'nodes' ? changed(now, want, main.nodes, branch.nodes) : changed(now, want)).length)) continue;
      items.push({ group, id, kind: mine.kind, conflict: !!theirs, ...(theirs ? { mainKind: theirs.kind } : {}) });
    }
  }
  // Inside something that is gone altogether, its own parts aren't news.
  const news = items.filter((i) => {
    if (i.group !== 'nodes' || i.conflict || i.kind === 'changed') return true;
    const nodes = i.kind === 'added' ? branch.nodes : base.nodes;
    const parent = nodes[i.id]?.parentId;
    return !items.some((o) => o.group === 'nodes' && o.id === parent && o.kind === i.kind && !o.conflict);
  });
  return { items: news, conflicts: items.filter((i) => i.conflict) };
}

/**
 * The design with the branch in it. `picks` says for every conflict which side stays, by `itemKey`; one that isn't
 * in there stays as it is in the design. The branch keeps its name to itself, except for a new name of the design.
 */
export function mergeDocs(base: DesignDocument, main: DesignDocument, branch: DesignDocument, picks: Record<string, Side>, measure?: TextMeasure): DesignDocument {
  const [b, m, r] = [base, main, branch].map(tables);
  const out: Record<string, Table> = Object.fromEntries(Object.entries(m).map(([g, t]) => [g, { ...t }]));
  const touched = new Set<string>();
  for (const group of new Set([...Object.keys(b), ...Object.keys(r)])) {
    const table = out[group] ??= {};
    for (const id of new Set([...Object.keys(b[group] ?? {}), ...Object.keys(r[group] ?? {})])) {
      const mine = kindOf(group, id, b, r);
      const [was, want] = [b[group]?.[id], r[group]?.[id]];
      if (!mine) continue;
      const theirs = kindOf(group, id, b, m);
      if (theirs && picks[`${group}:${id}`] !== 'branch') {
        const now = m[group]?.[id];
        // Not a real difference: both did the same.
        if (!(now && want && mine.kind === 'changed' && theirs.kind === 'changed' && stable(now) === stable(want))) continue;
      }
      if (group === 'nodes') touched.add(id);
      if (!want) { delete table[id]; continue; }
      // Taken whole when the person chose it, or when it is new. Otherwise only what the branch changed.
      if (theirs || !was || !table[id]) { table[id] = want; continue; }
      const next: Entry = { ...table[id] };
      for (const key of new Set([...Object.keys(was), ...Object.keys(want)])) {
        if (same(was[key], want[key])) continue;
        if (want[key] === undefined) delete next[key]; else next[key] = want[key];
      }
      table[id] = next;
    }
  }
  const { nodes, pages, ...styles } = out;
  const merged = heal({
    ...main, nodes: nodes as unknown as Nodes, pages: pages as unknown as DesignDocument['pages'], images: { ...main.images, ...branch.images },
    styles: { ...main.styles, ...Object.fromEntries(Object.entries(styles).map(([g, t]) => [g.slice(7), t])) } as DesignDocument['styles'],
    ...(branch.name !== base.name && main.name === base.name ? { name: branch.name } : {}),
  });
  // Groups, auto layout and copies of components find their new sizes and places.
  const edit = new Edit(merged, measure);
  for (const id of touched) { if (merged.nodes[id]) edit.touch(id); else for (const doc of [base, branch]) { const p = doc.nodes[id]?.parentId; if (p && merged.nodes[p]) edit.touch(p); } }
  return edit.finish();
}

/** The frame on a page, or the page itself, that a layer is seen in. */
export function sceneOf(nodes: Nodes, id: string): string {
  let at = id;
  while (nodes[at] && nodes[nodes[at].parentId]) at = nodes[at].parentId;
  return at;
}

export interface Scene { /** The outermost layer that is shown. */ id: string; page: string; items: MergeItem[] }
/** The changed layers, by the frame they are in, in the order of the pages. Styles and pages aren't in here. */
export function scenesOf(comparison: Comparison, base: DesignDocument, main: DesignDocument, branch: DesignDocument): Scene[] {
  const out = new Map<string, Scene>();
  for (const i of [...comparison.items, ...comparison.conflicts.filter((c) => !comparison.items.includes(c))]) {
    if (i.group !== 'nodes') continue;
    const doc = [branch, main, base].find((d) => d.nodes[i.id]);
    if (!doc) continue;
    const id = sceneOf(doc.nodes, i.id);
    const scene = out.get(id) ?? { id, page: pageOf(doc.nodes, i.id), items: [] };
    scene.items.push(i);
    out.set(id, scene);
  }
  const order = [...sortedPages(branch), ...sortedPages(main)].map((p) => p.id);
  return [...out.values()].sort((a, b) => order.indexOf(a.page) - order.indexOf(b.page));
}
