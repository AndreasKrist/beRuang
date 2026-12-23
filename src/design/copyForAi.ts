import type { Engine } from './engine/engine';
import type { DesignDocument } from './model/types';

/** As sharp as vision models look at pictures. Anything bigger is only made smaller again. */
const MOST_PX = 1568;

export async function screenshot(engine: Engine, doc: DesignDocument, id: string): Promise<Blob> {
  const box = engine.exportBounds(doc, id);
  return engine.exportNode(doc, id, Math.min(2, MOST_PX / Math.max(1, box.width, box.height)), 'png');
}

/**
 * Text and a picture of the design in one copy. Chat apps take both, code editors just the text.
 * Returns whether the picture came along: some browsers only copy text.
 */
export async function copyWithPicture(text: string, picture: () => Promise<Blob>): Promise<boolean> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const png = await picture();
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'image/png': png })]);
      return true;
    } catch { /* The text alone is still worth copying. */ }
  }
  await navigator.clipboard.writeText(text);
  return false;
}
