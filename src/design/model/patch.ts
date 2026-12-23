import { createNode, hasChildren, sortedPages, type Nodes } from './document.ts';
import type { DesignDocument, DesignNode, DesignPage } from './types.ts';

/*
 * What changed between two versions of a design, small enough to send while someone is drawing. The server puts
 * these in one order; everyone who applies them in that order ends up with the same design.
 */

/** `a`: the whole thing, new. `s` and `u`: fields that got a value, and fields that lost theirs. 0: gone. */
export type Change = 0 | { a: object } | { s?: Record<string, unknown>; u?: string[] };
type Changes = Record<string, Change>;
export interface DocPatch { nodes?: Changes; pages?: Changes; images?: Changes; styles?: Record<string, Changes>; name?: string; rev?: number }

type Map = Record<string, object>;
const same = (a: unknown, b: unknown): boolean => Object.is(a, b) || (typeof a === 'object' && typeof b === 'object' && !!a && !!b && JSON.stringify(a) === JSON.stringify(b));

function diffMap(a: Map, b: Map): Changes | undefined {
  if (a === b) return undefined;
  const out: Changes = {};
  for (const id in b) {
    const [was, is] = [a[id] as Record<string, unknown> | undefined, b[id] as Record<string, unknown>];
    if (was === is) continue;
    if (!was) { out[id] = { a: is }; continue; }
    const s: Record<string, unknown> = {};
    const u: string[] = [];
    for (const key in is) if (is[key] !== undefined && !same(was[key], is[key])) s[key] = is[key];
    for (const key in was) if (was[key] !== undefined && is[key] === undefined) u.push(key);
    if (Object.keys(s).length || u.length) out[id] = { ...(Object.keys(s).length ? { s } : {}), ...(u.length ? { u } : {}) };
  }
  for (const id in a) if (!(id in b)) out[id] = 0;
  return Object.keys(out).length ? out : undefined;
}

/** Null when nothing differs. Layers nobody touched are the same objects, so this is quick for big designs too. */
export function diffDocs(a: DesignDocument, b: DesignDocument): DocPatch | null {
  if (a === b) return null;
  const out: DocPatch = {};
  for (const key of ['nodes', 'pages', 'images'] as const) { const d = diffMap(a[key], b[key]); if (d) out[key] = d; }
  if (a.styles !== b.styles) {
    const styles: Record<string, Changes> = {};
    for (const group of new Set([...Object.keys(a.styles), ...Object.keys(b.styles)])) {
      const d = diffMap((a.styles as unknown as Record<string, Map>)[group] ?? {}, (b.styles as unknown as Record<string, Map>)[group] ?? {});
      if (d) styles[group] = d;
    }
    if (Object.keys(styles).length) out.styles = styles;
  }
  if (a.name !== b.name) out.name = b.name;
  if (a.spaceTokensRevision !== b.spaceTokensRevision && b.spaceTokensRevision !== undefined) out.rev = b.spaceTokensRevision;
  return Object.keys(out).length ? out : null;
}

function applyMap<T extends Map>(map: T, changes: Changes | undefined): T {
  if (!changes) return map;
  const out: Map = { ...map };
  let any = false;
  for (const id in changes) {
    const c = changes[id];
    if (c === 0) { if (id in out) { delete out[id]; any = true; } continue; }
    if ('a' in c) { out[id] = c.a; any = true; continue; }
    // Changing something that is gone doesn't bring it back.
    const was = out[id] as Record<string, unknown> | undefined;
    if (!was) continue;
    const next = { ...was, ...c.s };
    for (const key of c.u ?? []) delete next[key];
    out[id] = next;
    any = true;
  }
  return any ? out as T : map;
}

export function applyPatch(doc: DesignDocument, patch: DocPatch): DesignDocument {
  const next: DesignDocument = {
    ...doc, nodes: applyMap(doc.nodes, patch.nodes), pages: applyMap(doc.pages, patch.pages), images: applyMap(doc.images, patch.images),
    ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.rev !== undefined ? { spaceTokensRevision: patch.rev } : {}),
  };
  if (patch.styles) {
    const styles = { ...doc.styles } as unknown as Record<string, Map>;
    for (const group in patch.styles) styles[group] = applyMap(styles[group] ?? {}, patch.styles[group]);
    next.styles = styles as unknown as DesignDocument['styles'];
  }
  const moved = Object.values(patch.nodes ?? {}).some((c) => c === 0 || 'a' in c || !!c.s?.parentId) || Object.values(patch.pages ?? {}).some((c) => c === 0);
  return moved ? heal(next) : next;
}

/**
 * Two people can each do something fine that doesn't fit together: one deletes a frame while the other moves a
 * layer into it, or two frames go into each other. Everyone repairs it the same way, so nobody has to be asked:
 * a layer without a place goes to the first page, and a page is made when there is none.
 */
export function heal(doc: DesignDocument): DesignDocument {
  let { pages } = doc;
  if (!Object.keys(pages).length) {
    const page: DesignPage = { id: `${doc.id}-page`, name: 'Page 1', order: 'V', background: '#E7E5E1' };
    pages = { [page.id]: page };
  }
  let nodes: Nodes = doc.nodes;
  const home = sortedPages({ pages })[0].id;
  const fine = new Set<string>();
  const send = (id: string) => { if (nodes === doc.nodes) nodes = { ...nodes }; nodes[id] = { ...nodes[id], parentId: home }; };
  for (const id in doc.nodes) {
    const path: string[] = [];
    let at = id;
    while (!fine.has(at)) {
      const n: DesignNode | undefined = nodes[at];
      const loop = path.indexOf(at);
      // Which of them leaves the ring may not depend on where we came in.
      if (loop >= 0) { send(path.slice(loop).sort()[0]); break; }
      path.push(at);
      if (pages[n.parentId]) break;
      if (!nodes[n.parentId] || !hasChildren(nodes[n.parentId])) { send(at); break; }
      at = n.parentId;
    }
    path.forEach((p) => fine.add(p));
  }
  return nodes === doc.nodes && pages === doc.pages ? doc : { ...doc, nodes, pages };
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Reads a patch that came from someone else. Null for anything that isn't one; layers are filled up so nothing is missing. */
export function readPatch(text: string): DocPatch | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isMap(raw)) return null;
  const changes = (v: unknown, whole?: (id: string, a: Record<string, unknown>) => object | null): Changes | undefined => {
    if (!isMap(v)) return undefined;
    const out: Changes = {};
    for (const [id, c] of Object.entries(v)) {
      if (c === 0) out[id] = 0;
      else if (isMap(c) && isMap(c.a)) { const a = whole ? whole(id, c.a) : c.a; if (a) out[id] = { a }; }
      else if (isMap(c)) out[id] = { ...(isMap(c.s) ? { s: c.s } : {}), ...(Array.isArray(c.u) ? { u: c.u.filter((k): k is string => typeof k === 'string') } : {}) };
    }
    return out;
  };
  const node = (id: string, a: Record<string, unknown>): object | null => {
    const n = a as unknown as DesignNode;
    if (!['frame', 'group', 'rectangle', 'ellipse', 'polygon', 'line', 'text', 'vector'].includes(n.type) || typeof n.parentId !== 'string' || typeof n.order !== 'string') return null;
    return { ...createNode(n.type, { parentId: n.parentId, order: n.order }), ...n, id };
  };
  return {
    ...(raw.nodes ? { nodes: changes(raw.nodes, node) } : {}), ...(raw.pages ? { pages: changes(raw.pages) } : {}), ...(raw.images ? { images: changes(raw.images) } : {}),
    ...(isMap(raw.styles) ? { styles: Object.fromEntries(Object.entries(raw.styles).map(([g, c]) => [g, changes(c) ?? {}])) } : {}),
    ...(typeof raw.name === 'string' ? { name: raw.name } : {}), ...(typeof raw.rev === 'number' ? { rev: raw.rev } : {}),
  };
}
