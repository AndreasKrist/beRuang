import type { DesignDocument } from '../model/types';
import type { Engine } from './engine';

/** Live card pictures are stored in the database, so they have to stay small. */
const MAX_BYTES = 270_000;

export async function drawPicture(engine: Engine, doc: DesignDocument, nodeId: string): Promise<Blob> {
  const box = engine.exportBounds(doc, nodeId);
  const side = Math.max(box.width, box.height);
  let picture: Blob | null = null;
  for (const size of [1000, 700, 450, 280]) {
    const scale = Math.min(2, size / side);
    picture = await engine.exportNode(doc, nodeId, scale, 'webp').catch(() => engine.exportNode(doc, nodeId, scale, 'png'));
    if (picture.size <= MAX_BYTES) return picture;
  }
  return picture!;
}
