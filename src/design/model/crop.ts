import type { DesignNode, ImagePaint, Rect } from './types.ts';

/** How far a picture can be enlarged inside its frame. */
export const MAX_CROP = 10;

/** Where an image lands inside a w x h box. */
export function imageBox(p: ImagePaint, iw: number, ih: number, w: number, h: number): Rect {
  if (p.fit === 'stretch') return { x: 0, y: 0, width: w, height: h };
  const ratio = p.fit === 'fit' ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih) * p.zoom;
  const width = iw * ratio;
  const height = ih * ratio;
  const pan = p.fit === 'fill';
  return {
    x: ((w - width) / 2) * (1 + (pan ? p.panX : 0)), y: ((h - height) / 2) * (1 + (pan ? p.panY : 0)), width, height,
  };
}

/** The settings that put an image at `image` inside a w x h box. The box always stays covered. */
export function cropTo(image: Rect, iw: number, ih: number, w: number, h: number): Pick<ImagePaint, 'fit' | 'zoom' | 'panX' | 'panY'> {
  const cover = Math.max(w / iw, h / ih);
  const zoom = Math.min(MAX_CROP, Math.max(1, image.width / iw / cover));
  const pan = (at: number, size: number, room: number) => {
    const slack = (room - size) / 2;
    return Math.abs(slack) < 0.01 ? 0 : Math.round(Math.min(1, Math.max(-1, at / slack - 1)) * 1e5) / 1e5 || 0;
  };
  return { fit: 'fill', zoom: Math.round(zoom * 1e5) / 1e5, panX: pan(image.x, iw * cover * zoom, w), panY: pan(image.y, ih * cover * zoom, h) };
}

/** The front image of a layer, which is the one cropping works on. */
export const imageOf = (n: DesignNode | undefined): ImagePaint | null =>
  (n && n.type !== 'text' ? [...n.fills].reverse().find((p): p is ImagePaint => p.type === 'image' && p.visible) : undefined) ?? null;
