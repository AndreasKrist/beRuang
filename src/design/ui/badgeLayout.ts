import type { Point, Rect } from '../model/types';

const BADGE_HEIGHT = 18;
const MARGIN = 8;

function intersects(a: Rect, b: Rect, pad = 6): boolean {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width > b.x - pad &&
    a.y < b.y + b.height + pad &&
    a.y + a.height > b.y - pad
  );
}

/**
 * Computes a visible (center-x, top-y) placement for a selection's size badge
 * so it never hides behind the bottom toolbar or clips outside the viewport.
 */
export function placeSizeBadge(
  pts: Point[],
  badgeWidth: number,
  viewport: { width: number; height: number },
  toolbarRect: Rect | null
): { x: number; y: number } {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const halfW = badgeWidth / 2;
  const cx = Math.max(halfW + MARGIN, Math.min(viewport.width - halfW - MARGIN, (minX + maxX) / 2));
  const defaultY = maxY + 8;

  const rectAt = (y: number): Rect => ({ x: cx - halfW, y, width: badgeWidth, height: BADGE_HEIGHT });
  const hitsToolbar = (y: number) => (toolbarRect ? intersects(rectAt(y), toolbarRect, 6) : false);
  const overflowsBottom = (y: number) => y + BADGE_HEIGHT > viewport.height - MARGIN;

  if (!hitsToolbar(defaultY) && !overflowsBottom(defaultY)) {
    return { x: cx, y: defaultY };
  }

  // 1. Prefer sitting cleanly just above the toolbar when the selection extends into/past the toolbar zone
  if (toolbarRect) {
    const aboveToolbarY = toolbarRect.y - BADGE_HEIGHT - 10;
    if (aboveToolbarY >= Math.max(MARGIN, minY + 6) && !hitsToolbar(aboveToolbarY)) {
      return { x: cx, y: aboveToolbarY };
    }
  }

  // 2. Otherwise flip above the selection box
  const aboveSelectionY = minY - BADGE_HEIGHT - 8;
  if (aboveSelectionY >= MARGIN && !hitsToolbar(aboveSelectionY)) {
    return { x: cx, y: aboveSelectionY };
  }

  // 3. Final safe clamp inside the visible canvas above the toolbar
  const maxSafeY = toolbarRect
    ? Math.max(MARGIN, toolbarRect.y - BADGE_HEIGHT - 10)
    : Math.max(MARGIN, viewport.height - BADGE_HEIGHT - MARGIN);
  return { x: cx, y: Math.max(MARGIN, Math.min(maxSafeY, defaultY)) };
}
