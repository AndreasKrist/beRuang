import { childrenOf, createDocument, Edit, newId } from './document.ts';
import type { DesignDocument, DesignImage, DesignNode } from './types.ts';

/*
 * Custom Design Templates (Phase 4.08).
 * Any frame can be saved as a reusable template ("My templates"), renamed, deleted,
 * inserted into an existing design, or used to start a new design.
 * Inserting creates normal editable layers while keeping component instances linked
 * whenever their main component exists in the target document.
 */

export interface DesignTemplate {
  id: string;
  name: string;
  width: number;
  height: number;
  nodes: DesignNode[];
  images: DesignImage[];
  preview?: string;
  createdAt: number;
  updatedAt: number;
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

/** Captures a frame and its full subtree into a portable DesignTemplate snapshot. */
export function extractFrameTemplate(
  doc: DesignDocument,
  frameId: string,
  name?: string,
  preview?: string,
): DesignTemplate | null {
  const root = doc.nodes[frameId];
  if (!root || root.type !== 'frame') return null;
  const nodes = collectSubtree(doc, frameId);
  const imgIds = new Set(
    nodes
      .flatMap((n) => [...n.fills, ...n.strokes])
      .flatMap((p) => (p.type === 'image' ? [p.imageId] : [])),
  );
  const images = [...imgIds].map((id) => doc.images[id]).filter(Boolean);
  const now = Date.now();
  return {
    id: newId(),
    name: (name?.trim() || root.name || 'Template').slice(0, 80),
    width: Math.max(1, Math.round(root.width)),
    height: Math.max(1, Math.round(root.height)),
    nodes,
    images,
    ...(preview ? { preview } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Inserts a saved template into `edit` at (x, y) inside `parentId` as normal editable layers.
 * Any component instances inside the template STAY LINKED if their main component exists in `edit.nodes`;
 * otherwise they cleanly detach into ordinary editable layers.
 */
export function insertTemplate(
  edit: Edit,
  template: DesignTemplate,
  parentId: string,
  x: number,
  y: number,
): string | null {
  if (!template.nodes.length) return null;
  for (const img of template.images) {
    if (!edit.images[img.id]) edit.images = { ...edit.images, [img.id]: img };
  }

  const rootOld = template.nodes[0];
  const idMap = new Map(template.nodes.map((n) => [n.id, newId()]));
  const rootNewId = idMap.get(rootOld.id)!;

  // Track which ancestor instances have a live main component in the target document.
  const liveInstanceOldIds = new Set<string>();
  for (const n of template.nodes) {
    if (n.instanceOf && edit.nodes[n.instanceOf]?.component) {
      liveInstanceOldIds.add(n.id);
    }
  }
  const byOldId = new Map(template.nodes.map((n) => [n.id, n]));
  const hasLiveInstanceAncestor = (oldId: string): boolean => {
    let cur = byOldId.get(oldId);
    while (cur && cur.parentId) {
      if (liveInstanceOldIds.has(cur.parentId)) return true;
      cur = byOldId.get(cur.parentId);
    }
    return false;
  };

  for (const n of template.nodes) {
    const id = idMap.get(n.id)!;
    const isRoot = n.id === rootOld.id;
    const keepInstance = Boolean(n.instanceOf && liveInstanceOldIds.has(n.id));
    const keepSource = Boolean(n.source && hasLiveInstanceAncestor(n.id));

    const {
      component: _comp,
      variantSet: _vs,
      variant: _v,
      componentProps: _cp,
      instanceOf: _inst,
      source: _src,
      overrides: _ovr,
      slot: _slot,
      slotOverridden: _so,
      ...base
    } = n;

    const restored: DesignNode = {
      ...base,
      id,
      parentId: isRoot ? parentId : (idMap.get(n.parentId) ?? rootNewId),
      ...(isRoot ? { name: template.name, order: edit.topOrder(parentId), x: Math.round(x), y: Math.round(y) } : {}),
      ...(keepInstance ? { instanceOf: n.instanceOf, ...(n.overrides ? { overrides: [...n.overrides] } : {}) } : {}),
      ...(keepSource ? {
        source: n.source,
        ...(n.overrides ? { overrides: [...n.overrides] } : {}),
        ...(n.slot ? { slot: true } : {}),
        ...(n.slotOverridden ? { slotOverridden: true } : {}),
      } : {}),
    };

    if (isRoot || idMap.has(n.parentId)) {
      edit.insert(restored);
    }
  }

  return rootNewId;
}

/** Builds a brand-new DesignDocument seeded with `template` placed at (0, 0) on the first page. */
export function createDocumentFromTemplate(
  template: DesignTemplate,
  docName?: string,
  pageName = 'Page 1',
): DesignDocument {
  const base = createDocument(docName?.trim() || template.name || 'Untitled design', undefined, pageName);
  const pageId = Object.keys(base.pages)[0];
  const edit = new Edit(base);
  insertTemplate(edit, template, pageId, 0, 0);
  return edit.finish();
}
