import { childrenOf } from './document.ts';
import type { DesignDocument, DesignImage, ImageCredit } from './types.ts';

/* Who made the photos in a design. CC BY asks to name them wherever the picture is used. */

export const creditText = (c: ImageCredit): string => `“${c.title}” by ${c.by}, ${c.license} (${c.licenseUrl}), ${c.source}`;

/** The photos with a credit that these layers show, each one once. */
export function creditedImages(doc: DesignDocument, ids: string[]): DesignImage[] {
  const found = new Map<string, DesignImage>();
  const seen = new Set<string>();
  const visit = (id: string): void => {
    const n = doc.nodes[id];
    if (!n || seen.has(id)) return;
    seen.add(id);
    for (const p of [...n.fills, ...n.strokes]) {
      if (!p.visible) continue;
      const image = p.type === 'image' || p.type === 'pattern' ? doc.images[p.imageId ?? ''] : undefined;
      if (image?.credit) found.set(image.id, image);
      if (p.type === 'pattern' && p.sourceFrameId) visit(p.sourceFrameId);
    }
    for (const k of childrenOf(doc.nodes, id)) if (k.visible) visit(k.id);
  };
  ids.forEach(visit);
  // The same photo added twice is still one photo.
  return [...new Map([...found.values()].map((i) => [i.credit!.source, i])).values()];
}

/** One line for each photo, or nothing. */
export const creditLines = (doc: DesignDocument, ids: string[]): string[] => creditedImages(doc, ids).map((i) => creditText(i.credit!));
