import type { Engine } from './engine/engine';
import { childrenOf, sortedPages } from './model/document';
import type { DesignDocument, DesignNode } from './model/types';

/* The little picture of a design in the list. */

const WIDE = 480;
/** Taller than this and only the top is shown: a whole landing page would be a strip nobody can make out. */
const TALLEST = 1.5;

/** The first layer with something on it: an empty frame says nothing about a design. */
export function coverOf(doc: DesignDocument): DesignNode | null {
  const shown = sortedPages(doc).flatMap((p) => childrenOf(doc.nodes, p.id).filter((n) => n.visible));
  const full = (n: DesignNode) => childrenOf(doc.nodes, n.id).some((k) => k.visible) || n.fills.some((f) => f.visible && f.type !== 'solid');
  return shown.find((n) => n.type === 'frame' && full(n)) ?? shown.find((n) => n.type !== 'frame') ?? shown[0] ?? null;
}

/** How big it is drawn, and how much of that is kept from the top. */
export function coverSize(width: number, height: number): { scale: number; crop: number | null } {
  const tall = height / width > TALLEST;
  const scale = Math.min(1, tall ? WIDE / width : WIDE / Math.max(width, height));
  return { scale, crop: tall ? Math.round(width * scale * 1.25) : null };
}

export async function drawCover(engine: Engine, doc: DesignDocument): Promise<Blob | null> {
  const cover = coverOf(doc);
  if (!cover) return null;
  const box = engine.exportBounds(doc, cover.id);
  const { scale, crop } = coverSize(box.width, box.height);
  const picture = await engine.exportNode(doc, cover.id, scale, 'webp').catch(() => engine.exportNode(doc, cover.id, scale, 'png'));
  if (!crop) return picture;
  const whole = await createImageBitmap(picture);
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [whole.width, Math.min(whole.height, crop)];
  canvas.getContext('2d')!.drawImage(whole, 0, 0);
  whole.close();
  return await new Promise((done) => canvas.toBlob((b) => done(b ?? picture), 'image/webp', 0.86));
}
