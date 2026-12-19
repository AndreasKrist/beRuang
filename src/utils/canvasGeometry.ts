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

type Box = Omit<CardBox, 'id'>;

const isClear = (cards: Box[], { x, y, width, height }: Box, gap: number) => cards.every((c) =>
  x + width + gap <= c.x || c.x + c.width + gap <= x ||
  y + height + gap <= c.y || c.y + c.height + gap <= y);

/** The first empty place on the board, clear of the top Canvas/Map controls. */
export function freeSpot(cards: Box[], width: number, height: number): Point {
  for (let row = 0; row < 60; row++) {
    for (let column = 0; column < 4; column++) {
      const spot = { x: 40 + column * 340, y: 92 + row * 110 };
      if (isClear(cards, { ...spot, width, height }, 28)) return spot;
    }
  }
  return { x: 40, y: 92 };
}

/** The empty place closest to where someone is looking. */
export function spotNear(cards: Box[], box: Box): Point {
  const steps = Array.from({ length: 31 }, (_, i) => (i - 15) * 50);
  const spots = steps.flatMap((dx) => steps.map((dy) => ({ dx, dy })))
    .sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
  const found = spots.find(({ dx, dy }) =>
    isClear(cards, { ...box, x: box.x + dx, y: box.y + dy }, 16)) ?? { dx: 0, dy: 0 };
  return { x: worldCoordinate(box.x + found.dx), y: worldCoordinate(box.y + found.dy) };
}

const CHIP_HEIGHT = 28;
const CHIP_GAP = 8;

/**
 * The curve between two linked cards and the chip that sits on it, clear of both cards.
 * When the cards are too close for the chip to fit between them, the curve bends out
 * to the nearest open spot and takes the chip along.
 */
export function linkWire(from: Box, to: Box, label: string) {
  const x1 = from.x + from.width / 2;
  const y1 = from.y + from.height / 2;
  const x2 = to.x + to.width / 2;
  const y2 = to.y + to.height / 2;
  const width = Math.max(64, Math.min(112, Math.ceil(40 + label.length * 7)));
  const height = CHIP_HEIGHT;
  const chipAt = (p: Point): Box => ({ x: p.x - width / 2, y: p.y - height / 2, width, height });
  const fits = (p: Point) => isClear([from, to], chipAt(p), CHIP_GAP);
  let cx = (x1 + x2) / 2;
  let cy = (y1 + y2) / 2 - 28;
  const onCurve = (t: number): Point => ({
    x: (1 - t) ** 2 * x1 + 2 * t * (1 - t) * cx + t ** 2 * x2,
    y: (1 - t) ** 2 * y1 + 2 * t * (1 - t) * cy + t ** 2 * y2,
  });

  // Middle of the longest stretch of line where the chip touches neither card.
  let best = { start: 0, length: 0 };
  let run = 0;
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    run = fits(onCurve(i / steps)) ? run + 1 : 0;
    if (run > best.length) best = { start: i - run + 1, length: run };
  }
  if (best.length) {
    const spot = onCurve((best.start + (best.length - 1) / 2) / steps);
    return { x1, y1, cx, cy, x2, y2, chip: chipAt(spot) };
  }

  const middle = onCurve(0.5);
  const cards = [from, to];
  const xs = [middle.x, ...cards.flatMap((c) => [c.x - CHIP_GAP - width / 2, c.x + c.width + CHIP_GAP + width / 2])];
  const ys = [middle.y, ...cards.flatMap((c) => [c.y - CHIP_GAP - height / 2, c.y + c.height + CHIP_GAP + height / 2])];
  const far = (p: Point) => Math.hypot(p.x - middle.x, p.y - middle.y);
  const spot = xs
    .flatMap((x) => ys.map((y) => ({ x, y })))
    .filter(fits)
    .sort((a, b) => far(a) - far(b))[0] ?? middle;
  cx = 2 * spot.x - (x1 + x2) / 2;
  cy = 2 * spot.y - (y1 + y2) / 2;
  return { x1, y1, cx, cy, x2, y2, chip: chipAt(spot) };
}
