import type { Actions } from './actions';
import { builtinEntry, type BuiltinImage } from './model/builtinImages';
import { createNode, newId, solid } from './model/document';
import { drawPath, insertElement, type ElementShape } from './model/elements';
import { applyFontPair, insertFontPair, type FontPair } from './model/fontPairs';
import { ICON_SETS, type IconEntry, type IconSet } from './model/icons';
import { imagePaint } from './model/photos';
import type { Paint } from './model/types';

/* What the library panel puts into a design. Kept out of `actions.ts` so the editor opens without it. */

export function placeElement(actions: Actions, element: ElementShape, name: string): void {
  const { parentId, x, y, room } = actions.spot();
  const size = Math.max(16, Math.round(room * (element.group === 'dividers' ? 0.6 : 0.4)));
  const high = element.group === 'dividers' ? size / 20 : size / 2;
  actions.editor.edit((e) => [insertElement(e, element, parentId, Math.round(x - size / 2), Math.round(y - high), size, name)]);
}

export function placeIcon(actions: Actions, icon: IconEntry, set: IconSet): void {
  const { parentId, x, y, room } = actions.spot();
  const { size: grid, line } = ICON_SETS[set];
  const size = Math.max(24, Math.min(96, Math.round(room * 0.15)));
  actions.editor.edit((e) => {
    // The empty box around the drawing stays, so icons line up with each other and with text.
    const box = e.insert(createNode('frame', { parentId, order: e.topOrder(parentId), name: icon.name, x: Math.round(x - size / 2), y: Math.round(y - size / 2), width: size, height: size, fills: [], clip: false, lockRatio: true })).id;
    drawPath(e, icon.d, box, 0, 0, size / grid, {
      name: 'Vector', constraints: { h: 'scale', v: 'scale' },
      ...(line ? { fills: [], strokes: [solid('#16161A')], strokeWidth: (2 * size) / grid, strokeCap: 'round', strokeJoin: 'round' } : { fills: [solid('#16161A')], strokes: [] }),
    });
    return [box];
  });
}

/** A built-in texture as a layer over the selected frame, or as one more fill of what is selected. */
export function placeTexture(actions: Actions, texture: BuiltinImage, name: string, asFill: boolean): void {
  const image = builtinEntry(texture.asset);
  const { selection, doc } = actions.editor.state;
  const paint = (): Paint => (texture.repeats
    ? { id: newId(), type: 'pattern', imageId: image.id, scale: 0.5, spacing: 0, offsetX: 0, offsetY: 0, opacity: 1, visible: true }
    : imagePaint(image.id));
  if (asFill && selection.length) {
    const blendMode = texture.kind === 'texture' ? 'multiply' as const : undefined;
    actions.editor.edit((e) => {
      e.images = { ...e.images, [image.id]: image };
      for (const id of selection) e.patch(id, { fills: [...e.nodes[id].fills, { ...paint(), ...(blendMode ? { blendMode } : {}) }] });
      return selection;
    });
    return;
  }
  const { parentId, x, y, room } = actions.spot();
  const parent = doc.nodes[parentId];
  const [width, height] = parent ? [parent.width, parent.height] : [Math.round(room * 0.6), Math.round(room * 0.6 * (texture.height / texture.width))];
  actions.editor.edit((e) => {
    e.images = { ...e.images, [image.id]: image };
    return [e.insert(createNode('rectangle', {
      parentId, order: e.topOrder(parentId), name, x: parent ? 0 : Math.round(x - width / 2), y: parent ? 0 : Math.round(y - height / 2), width, height, fills: [paint()],
      ...(parent?.layout ? { absolute: true } : {}), ...(parent && texture.kind === 'texture' ? { blendMode: 'multiply' } : {}),
    })).id];
  });
}

/** Dresses the selected texts, or adds a heading and a line of text when nothing with text is selected. */
export function placeFontPair(actions: Actions, pair: FontPair, heading: string, body: string): void {
  const { editor } = actions;
  const { selection } = editor.state;
  let done = 0;
  editor.edit((e) => { done = applyFontPair(e, selection, pair); return selection; });
  if (done) return;
  const { parentId, x, y, room } = actions.spot();
  const size = Math.max(16, Math.min(120, Math.round(room * 0.1)));
  editor.edit((e) => [insertFontPair(e, pair, parentId, Math.round(x - size * 4), Math.round(y - size), size, heading, body)]);
}
