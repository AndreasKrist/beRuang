import { childrenOf, newId, type Edit } from './document.ts';
import type { DesignDocument, DesignImage, DesignNode } from './types.ts';

/*
 * Cross-file Space Component Library (Phase B / 2.12).
 * Extracts reusable component definitions (standalone components and variant sets) into a portable
 * snapshot stored per Space, and inserts them cleanly into any other design in the same Space.
 */

export interface LibraryComponentEntry {
  id: string; // Original root component or variantSet id
  name: string;
  isVariantSet: boolean;
  variantCount: number;
  width: number;
  height: number;
  nodes: DesignNode[];
  images: DesignImage[];
}

export interface SpaceComponentLibrary {
  version: number;
  sourceDesignId: string;
  sourceDesignName: string;
  updatedAt: number;
  items: LibraryComponentEntry[];
  /** Logos and templates of the space's brand. Publishing components leaves them alone. */
  brand?: import('./brand.ts').Brand;
}

const collectSubtree = (doc: DesignDocument, rootId: string): DesignNode[] => {
  const root = doc.nodes[rootId];
  if (!root) return [];
  const out: DesignNode[] = [{ ...root, x: 0, y: 0, parentId: '' }];
  const walk = (id: string) => {
    for (const kid of childrenOf(doc.nodes, id)) {
      out.push({ ...kid });
      walk(kid.id);
    }
  };
  walk(rootId);
  return out;
};

/** Packages all components and variant sets in `doc` into a SpaceComponentLibrary snapshot. */
export function extractSpaceLibrary(doc: DesignDocument, version = 1): SpaceComponentLibrary {
  const roots = Object.values(doc.nodes)
    .filter((n) => (n.variantSet ? childrenOf(doc.nodes, n.id).length > 0 : n.component && !doc.nodes[n.parentId]?.variantSet))
    .sort((a, b) => a.name.localeCompare(b.name));

  const items: LibraryComponentEntry[] = roots.map((root) => {
    const nodes = collectSubtree(doc, root.id);
    const imgIds = new Set(
      nodes.flatMap((n) => [...n.fills, ...n.strokes]).flatMap((p) => (p.type === 'image' ? [p.imageId] : [])),
    );
    const images = [...imgIds].map((id) => doc.images[id]).filter(Boolean);
    const kids = root.variantSet ? childrenOf(doc.nodes, root.id) : [];
    const sample = root.variantSet ? kids[0] : root;
    return {
      id: root.id,
      name: root.name,
      isVariantSet: Boolean(root.variantSet),
      variantCount: kids.length,
      width: Math.round(sample.width),
      height: Math.round(sample.height),
      nodes,
      images,
    };
  });

  return {
    version,
    sourceDesignId: doc.id,
    sourceDesignName: doc.name,
    updatedAt: Date.now(),
    items,
  };
}

/**
 * Inserts a Space Library component into `edit` at (x, y) inside `parentId` as fresh editable layers
 * tagged with `libraryRef`, preserving all Auto Layout, text styles, and variants.
 */
export function insertLibraryComponent(
  edit: Edit,
  entry: LibraryComponentEntry,
  version: number,
  parentId: string,
  x: number,
  y: number,
): string | null {
  if (!entry.nodes.length) return null;
  for (const img of entry.images) {
    if (!edit.images[img.id]) edit.images = { ...edit.images, [img.id]: img };
  }
  const sourceNodes = entry.isVariantSet
    ? (() => {
        // Insert the first variant cleanly as a ready-to-use component copy
        const firstVariant = entry.nodes.find((n) => n.parentId === entry.id && n.component) ?? entry.nodes[0];
        const byParent = new Map<string, DesignNode[]>();
        for (const n of entry.nodes) {
          byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), n]);
        }
        const sub: DesignNode[] = [{ ...firstVariant, x: 0, y: 0, parentId: '' }];
        const walk = (id: string) => {
          for (const k of byParent.get(id) ?? []) {
            sub.push(k);
            walk(k.id);
          }
        };
        walk(firstVariant.id);
        return sub;
      })()
    : entry.nodes;

  const idMap = new Map(sourceNodes.map((n) => [n.id, newId()]));
  const rootOldId = sourceNodes[0].id;
  const rootNewId = idMap.get(rootOldId)!;

  for (const n of sourceNodes) {
    const id = idMap.get(n.id)!;
    if (n.id === rootOldId) {
      const { component: _c, variantSet: _vs, variant: _v, ...rest } = n;
      edit.insert({
        ...rest,
        id,
        name: entry.name,
        parentId,
        order: edit.topOrder(parentId),
        x: Math.round(x),
        y: Math.round(y),
        libraryRef: { componentId: entry.id, version },
      });
    } else if (idMap.has(n.parentId)) {
      const { component: _c, source: _s, overrides: _o, ...rest } = n;
      edit.insert({
        ...rest,
        id,
        parentId: idMap.get(n.parentId)!,
      });
    }
  }
  return rootNewId;
}
