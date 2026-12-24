import type { Actions } from './actions';
import { builtinEntry, type BuiltinImage } from './model/builtinImages';
import { isInsideInstance } from './model/components';
import { ancestorsOf, childrenOf, createNode, newId, solid } from './model/document';
import { insertElement, type ElementShape } from './model/elements';
import { applyFontPair, insertFontPair, type FontPair } from './model/fontPairs';
import type { IconEntry, IconSet } from './model/icons';
import { dressIcon, insertIcon, swapIcon } from './model/iconLayer';
import { colorBehind } from './model/backdrop';
import { inkOn } from './model/defaults';
import { prefs } from './prefs';
import { unionRects } from './model/geometry';
import { insertMockup, mockupScreen, type MockupFit, type MockupKind, type MockupView } from './model/mockups';
import { insertPhotoGrid, type PhotoGrid } from './model/photoGrids';
import { hasPhoto, imagePaint } from './model/photos';
import { readSvg } from './engine/svgImport';
import type { BrandLogo } from './model/brand';
import { dataImageToBlob } from './model/svgImportHelpers';
import type { DesignImage, Paint, TextLook } from './model/types';

/* What the library panel puts into a design. Kept out of `actions.ts` so the editor opens without it. */

export function placeElement(actions: Actions, element: ElementShape, name: string): void {
  const { parentId, x, y, room } = actions.spot();
  const size = Math.max(16, Math.round(room * (element.group === 'dividers' ? 0.6 : 0.4)));
  const high = element.group === 'dividers' ? size / 20 : size / 2;
  actions.editor.edit((e) => [insertElement(e, element, parentId, Math.round(x - size / 2), Math.round(y - high), size, name)]);
}

/** A new icon in the size, color and line that were picked for it, or another drawing for the icons that wait for one. */
export function placeIcon(actions: Actions, icon: IconEntry, set: IconSet): void {
  const { editor } = actions;
  const { replacing } = editor.state;
  if (replacing?.kind === 'icon') {
    editor.edit((e) => { for (const id of replacing.ids) swapIcon(e, id, icon, set); return replacing.ids; });
    editor.set({ replacing: null });
    return;
  }
  const { parentId, x, y } = actions.spot();
  const { iconSize: size, iconColor, iconStroke: weight } = prefs();
  editor.edit((e) => {
    const id = insertIcon(e, icon, set, parentId, x, y, { size, color: iconColor || '#16161A', weight });
    if (!iconColor) dressIcon(e, id, { paint: solid(inkOn(colorBehind(e, id).hex)) });
    return [id];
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
  editor.edit((e) => {
    const box = insertFontPair(e, pair, parentId, Math.round(x - size * 4), Math.round(y - size), size, heading, body);
    const paint = solid(inkOn(colorBehind(e, box).hex));
    for (const n of e.children(box)) e.patch(n.id, { fills: [{ ...paint, id: newId() }] });
    return [box];
  });
}

/** A collage. Selected photos move into it, in the order they lie on the canvas. */
export function placePhotoGrid(actions: Actions, grid: PhotoGrid, name: string): void {
  const { editor } = actions;
  const { doc, selection } = editor.state;
  const photos = selection.map((id) => doc.nodes[id]).filter((n) => n && hasPhoto(n) && !isInsideInstance(doc.nodes, n.id) && !childrenOf(doc.nodes, n.id).length).slice(0, grid.count);
  const images = photos.map((n) => n.fills.filter((p) => p.type === 'image').at(-1)!.imageId);
  if (photos.length) {
    const box = unionRects(photos.map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height })))!;
    const { parentId } = photos[0];
    editor.edit((e) => {
      photos.forEach((n) => e.remove(n.id));
      return [insertPhotoGrid(e, grid, e.nodes[parentId] || e.pages[parentId] ? parentId : editor.state.pageId, Math.round(box.x), Math.round(box.y), Math.round(Math.max(200, box.width)), name, images)];
    });
    return;
  }
  const { parentId, x, y, room } = actions.spot();
  const width = Math.round(room * 0.8 * Math.min(1, grid.ratio));
  editor.edit((e) => [insertPhotoGrid(e, grid, parentId, Math.round(x - width / 2), Math.round(y - width / grid.ratio / 2), width, name)]);
}

/** Next to the selected frame, or the one the selection is in. False when there is none. */
export function placeMockup(actions: Actions, kind: MockupKind, view: MockupView, name: string, fit: MockupFit): boolean {
  const { nodes } = actions.editor.state.doc;
  const [id] = actions.editor.state.selection;
  const frame = id && [id, ...ancestorsOf(nodes, id)].filter((a) => nodes[a]?.type === 'frame').at(-1);
  if (!frame) return false;
  const { width, height } = mockupScreen(kind, nodes[frame].width, nodes[frame].height, fit);
  const room = Math.min(width, height) * 0.2;
  actions.placeFrame(width, height, (e, page, x, y) => insertMockup(e, frame, kind, view, page, x + room, y, name, fit));
  return true;
}

/** An SVG logo lands as shapes, any other as a picture. */
export async function placeLogo(actions: Actions, logo: BrandLogo, addImage: (file: File) => Promise<DesignImage | null>): Promise<boolean> {
  if (logo.kind === 'svg') {
    const drawing = readSvg(logo.data);
    if (drawing) actions.addDrawing(drawing, logo.name);
    return !!drawing;
  }
  const blob = dataImageToBlob(logo.data);
  const image = blob && await addImage(new File([blob], `${logo.name}.webp`, { type: blob.type })).catch(() => null);
  if (image) actions.addImages([image]);
  return !!image;
}

/** The fonts of the brand, used like any pair. */
export function placeFonts(actions: Actions, heading: TextLook, body: TextLook, title: string, line: string): void {
  placeFontPair(actions, { id: 'brand', en: '', idn: '', heading: { family: heading.fontFamily, weight: heading.fontWeight, italic: heading.italic }, body: { family: body.fontFamily, weight: body.fontWeight } }, title, line);
}
