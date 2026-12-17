type Point = { x: number; y: number };
type CardBox = Point & { id: string; width: number; height: number };
type Sample = [number, number];

export const clampZoom = (value: number) => Math.max(0.1, Math.min(2, value));
export const worldCoordinate = (value: number) =>
  Math.max(-20000, Math.min(20000, Math.round(value * 10) / 10));

export function dragBox(
  drag: { mode: 'move' | 'resize'; item: CardBox; startX: number; startY: number },
  event: { clientX: number; clientY: number },
  zoom: number
): CardBox {
  const { id, x, y, width, height } = drag.item;
  const dx = Math.round((event.clientX - drag.startX) / zoom);
  const dy = Math.round((event.clientY - drag.startY) / zoom);
  return drag.mode === 'move'
    ? { id, x: worldCoordinate(x + dx), y: worldCoordinate(y + dy), width, height }
    : { id, x, y, width: Math.min(1400, Math.max(200, width + dx)), height: Math.min(1400, Math.max(140, height + dy)) };
}

// Keep the same world point underneath the moving midpoint of both fingers.
export function pinchView(pan: Point, zoom: number, previous: Point, next: Point, other: Point) {
  const before = Math.hypot(previous.x - other.x, previous.y - other.y);
  const after = Math.hypot(next.x - other.x, next.y - other.y);
  const scale = before > 12 && after > 12 ? clampZoom(zoom * after / before) : zoom;
  const ratio = scale / zoom;
  return {
    zoom: scale,
    pan: {
      x: (next.x + other.x) / 2 - ((previous.x + other.x) / 2 - pan.x) * ratio,
      y: (next.y + other.y) / 2 - ((previous.y + other.y) / 2 - pan.y) * ratio,
    },
  };
}

// A single stroke must fit both the point count and serialized size limits.
// Each rounded pair takes at most 20 characters including its separator.
// Account for the outer brackets as well.
const sampleLimit = Math.floor((30000 - 1) / 20);

export function compactStroke(points: Sample[]): Sample[] {
  if (points.length <= sampleLimit) return points;
  const step = (points.length - 1) / (sampleLimit - 1);
  return Array.from({ length: sampleLimit }, (_, i) => points[Math.round(i * step)]);
}
